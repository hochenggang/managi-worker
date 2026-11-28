// WebDAV 备份客户端：账号只存 localStorage，不进入 AppConfig，也不会被导出。
//
// 浏览器不能跨域对 WebDAV 服务器发 PROPFIND/MKCOL/PUT，所以实际请求由
// Worker 的 /api/webdav 代发；这里只负责校验、持久化与错误归一化。

import { getApiBase } from '@/api'
import { toErrorMessage } from '@/helper'

export type WebdavAction = 'test' | 'export' | 'import'

export interface WebdavAccount {
  server: string
  username: string
  password: string
}

interface WebdavProxyResult {
  ok: boolean
  status: number
  error?: string
  data?: string
}

export const WEBDAV_ACCOUNT_STORAGE_KEY = 'managi-webdav-account'

/** loadWebdavAccount 读取本地账号；缺字段/JSON 损坏都当未配置，避免半份凭据可用。 */
export function loadWebdavAccount(): WebdavAccount | null {
  let raw: string | null
  try {
    raw = localStorage.getItem(WEBDAV_ACCOUNT_STORAGE_KEY)
  } catch {
    // 隐私模式/站点禁止存储时读取就会抛；此时等同于没有配置
    return null
  }
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Partial<WebdavAccount> | null
    if (!value || typeof value.server !== 'string' || typeof value.username !== 'string'
      || typeof value.password !== 'string') {
      return null
    }
    if (!value.server.trim() || !value.username || !value.password) return null
    return { server: value.server, username: value.username, password: value.password }
  } catch {
    return null
  }
}

export function saveWebdavAccount(account: WebdavAccount): void {
  try {
    localStorage.setItem(WEBDAV_ACCOUNT_STORAGE_KEY, JSON.stringify(account))
  } catch {
    throw new Error('浏览器禁用了本地存储，WebDAV 账号无法保存')
  }
}

export function clearWebdavAccount(): void {
  try {
    localStorage.removeItem(WEBDAV_ACCOUNT_STORAGE_KEY)
  } catch {
    // 存储被禁用时本来就没有可清除的持久账号；不让退出按钮把页面弄崩
  }
}

/** normalizeWebdavServer 统一成带尾斜杠、无查询/锚点的目录地址；导出路径会拼在它后面。 */
export function normalizeWebdavServer(server: string): string {
  try {
    const url = new URL(server.trim())
    url.hash = ''
    url.search = ''
    if (!url.pathname.endsWith('/')) url.pathname += '/'
    return url.toString()
  } catch {
    const trimmed = server.trim()
    return trimmed.endsWith('/') ? trimmed : `${trimmed}/`
  }
}

/** testWebdav 只测连通与凭据；成功才允许把账号落进 localStorage。 */
export async function testWebdav(account: WebdavAccount): Promise<void> {
  await call({ ...account, action: 'test' })
}

export async function exportToWebdav(account: WebdavAccount, config: string): Promise<void> {
  await call({ ...account, action: 'export', data: config })
}

/** importFromWebdav 取回 config.json 原文；解析与校验由调用方统一做。 */
export async function importFromWebdav(account: WebdavAccount): Promise<string> {
  const result = await call({ ...account, action: 'import' })
  if (typeof result.data !== 'string' || !result.data) {
    throw new Error('WebDAV 返回的配置为空')
  }
  return result.data
}

async function call(body: WebdavAccount & { action: WebdavAction; data?: string }): Promise<WebdavProxyResult> {
  let response: Response
  try {
    response = await fetch(`${getApiBase()}/api/webdav`, {
      method: 'POST',
      // 同源 Cookie 能自动带上；跨源自定义 API 也要显式带凭据
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch (error) {
    throw new Error(`无法连接 WebDAV 代理：${toErrorMessage(error)}`)
  }

  let payload: Partial<WebdavProxyResult> | null = null
  try {
    payload = await response.json() as Partial<WebdavProxyResult>
  } catch {
    // 代理返回了非 JSON（例如网关错误页），下面按 HTTP 状态兜底
  }
  if (!response.ok) {
    throw new Error(payload?.error || `WebDAV 代理请求失败（HTTP ${response.status}）`)
  }
  if (!payload || payload.ok !== true) {
    throw new Error(payload?.error || 'WebDAV 操作失败')
  }
  return payload as WebdavProxyResult
}
