import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearWebdavAccount, exportToWebdav, importFromWebdav, loadWebdavAccount,
  normalizeWebdavServer, saveWebdavAccount, testWebdav,
} from '@/webdav'

const KEY = 'managi-webdav-account'
const account = { server: 'https://dav.example/dav/', username: 'u', password: 'p' }

beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('WebDAV 客户端', () => {
  it('账号只存 localStorage；缺字段与坏 JSON 都当未配置', () => {
    saveWebdavAccount(account)
    expect(loadWebdavAccount()).toEqual(account)

    localStorage.setItem(KEY, JSON.stringify({ server: account.server, username: 'u' }))
    expect(loadWebdavAccount()).toBeNull()
    localStorage.setItem(KEY, '{bad json')
    expect(loadWebdavAccount()).toBeNull()

    clearWebdavAccount()
    expect(loadWebdavAccount()).toBeNull()
  })

  it('服务器地址补尾斜杠，避免把 /dav 拼成 /managi', () => {
    expect(normalizeWebdavServer('https://dav.example/dav')).toBe('https://dav.example/dav/')
    expect(normalizeWebdavServer(' https://dav.example/dav/ ')).toBe('https://dav.example/dav/')
  })

  it('测试连通把账号与 action 发给 /api/webdav，不写进配置', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, status: 207 }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await testWebdav(account)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('/api/webdav')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('include')
    expect(JSON.parse(init.body as string)).toMatchObject({ action: 'test', ...account })
  })

  it('导出带配置正文；导入返回服务端 data', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as { action: string }
      return new Response(JSON.stringify(
        body.action === 'import'
          ? { ok: true, status: 200, data: '{"nodes":{}}' }
          : { ok: true, status: 201 },
      ), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    await exportToWebdav(account, '{"nodes":{}}')
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string))
      .toMatchObject({ action: 'export', data: '{"nodes":{}}' })

    await expect(importFromWebdav(account)).resolves.toBe('{"nodes":{}}')
    vi.unstubAllGlobals()
  })

  it('代理失败时把错误原文抛出来，交给 UI 提示', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ ok: false, status: 401, error: 'WebDAV 账号或密码不正确' }), { status: 200 },
    )))
    await expect(testWebdav(account)).rejects.toThrow('WebDAV 账号或密码不正确')

    vi.stubGlobal('fetch', vi.fn(async () => new Response('gateway down', { status: 502 })))
    await expect(testWebdav(account)).rejects.toThrow('WebDAV 代理请求失败')
    vi.unstubAllGlobals()
  })

  it('网络层失败归一成可读提示', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    await expect(testWebdav(account)).rejects.toThrow('无法连接 WebDAV 代理')
    vi.unstubAllGlobals()
  })
})
