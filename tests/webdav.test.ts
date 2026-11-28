import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleWebdavRequest } from '../src/webdav';

const ORIGIN = 'https://managi.example';

function request(body: unknown): Request {
  return new Request(`${ORIGIN}/api/webdav`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function account(extra: Record<string, unknown> = {}) {
  return {
    server: 'https://dav.example/dav',
    username: 'user@example.com',
    password: 's3cret',
    ...extra,
  };
}

async function result(response: Response): Promise<{ ok: boolean; status: number; error?: string; data?: string }> {
  return await response.json() as { ok: boolean; status: number; error?: string; data?: string };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WebDAV 代理', () => {
  it('测试连通：对规范化后的 WebDAV 根发 PROPFIND，并带上 Basic 凭据', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 207 }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await handleWebdavRequest(request(account({ action: 'test' })));
    expect((await result(response)).ok).toBe(true);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://dav.example/dav/');
    expect(init.method).toBe('PROPFIND');
    expect(new Headers(init.headers).get('Depth')).toBe('0');
    expect(new Headers(init.headers).get('Authorization')).toBe(`Basic ${btoa('user@example.com:s3cret')}`);
  });

  it('账号密码里的非 ASCII 字符按 UTF-8 编进 Basic 头', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('', { status: 207 }));
    vi.stubGlobal('fetch', fetchMock);

    await handleWebdavRequest(request({
      server: 'https://dav.example/dav/',
      username: '张三',
      password: '密码',
      action: 'test',
    }));

    let binary = '';
    for (const byte of new TextEncoder().encode('张三:密码')) binary += String.fromCharCode(byte);
    const header = new Headers((fetchMock.mock.calls[0]![1] as RequestInit).headers).get('Authorization');
    expect(header).toBe(`Basic ${btoa(binary)}`);
  });

  it('导出：先 MKCOL 建目录，再 PUT 覆盖固定路径 config.json', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === 'MKCOL') return new Response(null, { status: 201 });
      if (init.method === 'PUT') return new Response(null, { status: 201 });
      return new Response('', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const config = '{"version":3,"nodes":{}}';
    const response = await handleWebdavRequest(request(account({ action: 'export', data: config })));
    expect((await result(response)).ok).toBe(true);

    const mkcol = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const put = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(mkcol[0]).toBe('https://dav.example/dav/managi/');
    expect(mkcol[1].method).toBe('MKCOL');
    expect(put[0]).toBe('https://dav.example/dav/managi/config.json');
    expect(put[1].method).toBe('PUT');
    expect(put[1].body).toBe(config);
  });

  it('目录已存在（MKCOL 回 405）不阻断导出', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
      new Response(null, { status: init.method === 'MKCOL' ? 405 : 204 }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await handleWebdavRequest(request(account({ action: 'export', data: '{}' })));
    expect((await result(response)).ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('凭据错误时 MKCOL 就停下，不继续 PUT', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await handleWebdavRequest(request(account({ action: 'export', data: '{}' })));
    const body = await result(response);
    expect(body.ok).toBe(false);
    expect(body.error).toContain('账号或密码不正确');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('导入：GET 固定路径并把正文原样返回', async () => {
    const fetchMock = vi.fn(async () => new Response('{"nodes":{}}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await handleWebdavRequest(request(account({ action: 'import' })));
    const body = await result(response);
    expect(body.ok).toBe(true);
    expect(body.data).toBe('{"nodes":{}}');

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://dav.example/dav/managi/config.json');
    expect(init.method).toBe('GET');
  });

  it('没有备份时明确说「没找到」，而不是笼统失败', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);

    const body = await result(await handleWebdavRequest(request(account({ action: 'import' }))));
    expect(body.ok).toBe(false);
    expect(body.error).toContain('没有找到');
  });

  it('拒绝非 http(s)、URL 内嵌凭据和缺账号密码', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    expect((await result(await handleWebdavRequest(request(account({ action: 'test', server: 'ftp://dav.example/' }))))).error)
      .toContain('http');
    expect((await result(await handleWebdavRequest(request(account({ action: 'test', server: 'https://u:p@dav.example/' }))))).error)
      .toContain('单独输入框');
    expect((await result(await handleWebdavRequest(request(account({ action: 'test', username: '' }))))).error)
      .toContain('不能为空');
    expect((await result(await handleWebdavRequest(request(account({ action: 'test', password: 'a\r\nX: 1' }))))).error)
      .toContain('换行');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('只接受 POST；未知动作不触发出站请求', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const get = new Request(`${ORIGIN}/api/webdav`);
    expect((await handleWebdavRequest(get)).status).toBe(405);
    expect((await result(await handleWebdavRequest(request(account({ action: 'delete' })))))?.error)
      .toContain('未知');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
