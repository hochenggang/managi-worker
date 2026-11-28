// WebDAV 备份代理：浏览器不能直接跨域发 PROPFIND/MKCOL/PUT，
// 这里把「测试连通性 / 导出 / 导入」三种固定动作转成服务端出站请求。
//
// 关键边界：
// - 只代理固定路径 <server>/managi/config.json，不接受任意 URL + 任意方法（避免变成开放代理）。
// - 账号密码只存在浏览器 localStorage，随单次请求进来，不落盘、不写日志、不进导出配置。
// - 上游响应按字节截断，避免一个异常大的文件把 Worker 内存顶爆。

const DIR_NAME = 'managi';
const FILE_PATH = 'managi/config.json';
const MAX_REQUEST_BYTES = 8 * 1024 * 1024;
const MAX_CONFIG_BYTES = 5 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 15_000;

interface WebdavBody {
  server?: unknown;
  username?: unknown;
  password?: unknown;
  action?: unknown;
  data?: unknown;
}

interface ProxyResult {
  ok: boolean;
  status: number;
  error?: string;
  data?: string;
}

function json(result: ProxyResult, status = 200): Response {
  return new Response(JSON.stringify(result), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function handleWebdavRequest(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return json({ ok: false, status: 405, error: 'WebDAV 代理只接受 POST' }, 405);
  }
  const contentLength = Number(request.headers.get('Content-Length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return json({ ok: false, status: 413, error: '配置过大，WebDAV 备份上限为 5MB' }, 413);
  }

  let body: WebdavBody;
  try {
    body = JSON.parse(await request.text()) as WebdavBody;
  } catch {
    return json({ ok: false, status: 400, error: '请求不是合法 JSON' }, 400);
  }
  if (typeof body !== 'object' || body === null) {
    return json({ ok: false, status: 400, error: '请求不是合法 JSON' }, 400);
  }

  let base: URL;
  try {
    base = normalizeServer(body.server);
  } catch (error) {
    return json({ ok: false, status: 400, error: (error as Error).message }, 400);
  }
  const username = typeof body.username === 'string' ? body.username : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!username || !password) {
    return json({ ok: false, status: 400, error: 'WebDAV 账号和密码不能为空' }, 400);
  }
  if (username.length > 256 || password.length > 1024) {
    return json({ ok: false, status: 400, error: 'WebDAV 账号或密码过长' }, 400);
  }
  if (/[\r\n]/.test(username) || /[\r\n]/.test(password)) {
    return json({ ok: false, status: 400, error: 'WebDAV 账号或密码不能包含换行' }, 400);
  }

  const headers = authHeaders(username, password);
  try {
    switch (body.action) {
      case 'test':
        return json(await testConnection(base, headers));
      case 'export':
        return json(await exportConfig(base, headers, body.data));
      case 'import':
        return json(await importConfig(base, headers));
      default:
        return json({ ok: false, status: 400, error: '未知的 WebDAV 动作' }, 400);
    }
  } catch (error) {
    return json(upstreamFailure(error));
  }
}

/** normalizeServer 只接受 http(s)，并把 base 统一成带尾斜杠的目录 URL。 */
function normalizeServer(value: unknown): URL {
  if (typeof value !== 'string' || !value.trim()) throw new Error('WebDAV 服务器地址不能为空');
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('WebDAV 服务器地址不是合法 URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('WebDAV 服务器地址必须以 http:// 或 https:// 开头');
  }
  if (url.username || url.password) throw new Error('账号密码请填在单独输入框中，不要写进服务器地址');
  url.hash = ''
  url.search = ''
  if (!url.pathname.endsWith('/')) url.pathname += '/'
  return url
}

function authHeaders(username: string, password: string): Headers {
  let binary = ''
  for (const byte of new TextEncoder().encode(`${username}:${password}`)) {
    binary += String.fromCharCode(byte)
  }
  return new Headers({
    Authorization: `Basic ${btoa(binary)}`,
    'User-Agent': 'managi-worker-webdav',
  })
}

function target(base: URL, relative: string): string {
  return new URL(relative, base).toString()
}

async function testConnection(base: URL, headers: Headers): Promise<ProxyResult> {
  const response = await upstream(base.toString(), {
    method: 'PROPFIND',
    headers: withHeaders(headers, { Depth: '0', 'Content-Type': 'application/xml; charset=utf-8' }),
    body: '<?xml version="1.0" encoding="utf-8"?><propfind xmlns="DAV:"><prop><resourcetype/></prop></propfind>',
  })
  if (response.status === 207 || response.status === 200) return { ok: true, status: response.status }
  return { ok: false, status: response.status, error: statusMessage(response.status, 'test') }
}

async function exportConfig(base: URL, headers: Headers, data: unknown): Promise<ProxyResult> {
  if (typeof data !== 'string' || !data) {
    return { ok: false, status: 400, error: '没有可导出的配置内容' };
  }
  if (new TextEncoder().encode(data).byteLength > MAX_CONFIG_BYTES) {
    return { ok: false, status: 413, error: '配置超过 5MB，无法写入 WebDAV' };
  }

  // 先建目录。已经存在时服务器回 405（部分实现回 301/302），都视为可继续。
  const mkcol = await upstream(target(base, `${DIR_NAME}/`), { method: 'MKCOL', headers });
  if (![200, 201, 204, 301, 302, 405].includes(mkcol.status)) {
    return { ok: false, status: mkcol.status, error: statusMessage(mkcol.status, 'mkdir') };
  }

  // 固定文件名 PUT：每次导出覆盖前一份，不做版本堆积。
  const put = await upstream(target(base, FILE_PATH), {
    method: 'PUT',
    headers: withHeaders(headers, { 'Content-Type': 'application/json; charset=utf-8' }),
    body: data,
  });
  if ([200, 201, 204].includes(put.status)) return { ok: true, status: put.status }
  return { ok: false, status: put.status, error: statusMessage(put.status, 'write') }
}

async function importConfig(base: URL, headers: Headers): Promise<ProxyResult> {
  const response = await upstream(target(base, FILE_PATH), { method: 'GET', headers });
  if (response.status !== 200) {
    return { ok: false, status: response.status, error: statusMessage(response.status, 'read') }
  }
  let text: string;
  try {
    text = await readLimited(response, MAX_CONFIG_BYTES);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('5MB')) return { ok: false, status: 413, error: message };
    return { ok: false, status: 0, error: `读取 WebDAV 备份失败：${message}` };
  }
  return { ok: true, status: response.status, data: text };
}

/** upstream 发一次带超时的出站请求；AbortError 统一变成可读的超时提示。 */
async function upstream(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal, redirect: 'follow' });
  } finally {
    clearTimeout(timer);
  }
}

function withHeaders(base: Headers, extra: Record<string, string>): Headers {
  const headers = new Headers(base);
  for (const [key, value] of Object.entries(extra)) headers.set(key, value);
  return headers;
}

/** readLimited 按字节累计读取上游正文；超过上限立刻取消流。 */
async function readLimited(response: Response, limit: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw new Error('WebDAV 备份超过 5MB，拒绝导入');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

function upstreamFailure(error: unknown): ProxyResult {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof Error && error.name === 'AbortError') {
    return { ok: false, status: 0, error: '连接 WebDAV 服务器超时，请检查地址和网络' };
  }
  return { ok: false, status: 0, error: `无法连接 WebDAV 服务器：${message}` };
}

/** statusMessage 把常见的 WebDAV 状态码翻译成用户能据以行动的提示。 */
function statusMessage(status: number, action: 'test' | 'mkdir' | 'write' | 'read'): string {
  if (status === 401) return 'WebDAV 账号或密码不正确';
  if (status === 403) return 'WebDAV 服务器拒绝访问（账号可能没有权限）';
  if (status === 404) {
    return action === 'read' ? 'WebDAV 上没有找到 managi/config.json 备份' : 'WebDAV 服务器地址或目录不存在';
  }
  if (status === 405) return 'WebDAV 服务器不支持该操作（HTTP 405，可能不是 WebDAV 服务或目录只读）';
  if (status === 409) return 'WebDAV 目录不存在或父目录不可写';
  if (status === 423) return 'WebDAV 上的配置被锁定，稍后再试';
  if (status === 429) return 'WebDAV 服务器请求过于频繁，稍后再试';
  if (status === 507) return 'WebDAV 服务器空间不足';
  if (status >= 500) return `WebDAV 服务器暂时不可用（HTTP ${status}）`;
  return `WebDAV 操作失败（HTTP ${status}）`;
}
