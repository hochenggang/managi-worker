import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import SettingsView from '@/views/SettingsView.vue'
import { useNodesStore } from '@/stores/nodesStore'
import { useShortcutsStore } from '@/stores/shortcutsStore'
import kh from '@/locales/zh.json'

const { mockTest, mockExport, mockImport, mockHandleError, mockHandleMsg, mockConfirm } = vi.hoisted(() => ({
  mockTest: vi.fn(),
  mockExport: vi.fn(),
  mockImport: vi.fn(),
  mockHandleError: vi.fn(),
  mockHandleMsg: vi.fn(),
  mockConfirm: vi.fn(() => Promise.resolve(true)),
}))

vi.mock('@/webdav', async (importActual) => ({
  ...(await importActual<typeof import('@/webdav')>()),
  testWebdav: mockTest,
  exportToWebdav: mockExport,
  importFromWebdav: mockImport,
}))

vi.mock('@/helper', async (importActual) => ({
  ...(await importActual<typeof import('@/helper')>()),
  handleError: mockHandleError,
  handleMsg: mockHandleMsg,
  toErrorMessage: (value: unknown) => (value instanceof Error ? value.message : String(value)),
}))

vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => ({ confirm: mockConfirm, confirmState: { value: {} }, accept: vi.fn(), cancel: vi.fn() }),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string, params?: Record<string, string>) => (params ? `${key}:${JSON.stringify(params)}` : key), locale: { value: 'zh' } }),
}))

const ACCOUNT_KEY = 'managi-webdav-account'
const account = { server: 'https://dav.example/dav/', username: 'u@example.com', password: 'p' }

function mountSettings() {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mount(SettingsView, { global: { plugins: [pinia] } })
}

async function openData(wrapper: ReturnType<typeof mountSettings>): Promise<void> {
  const nav = wrapper.findAll('.nav-item').find((item) => item.text() === 'settings.data.title')
  expect(nav).toBeTruthy()
  await nav!.trigger('click')
}

function dataButtons(wrapper: ReturnType<typeof mountSettings>) {
  return wrapper.findAll('.data-actions button')
}

async function fillAccount(wrapper: ReturnType<typeof mountSettings>): Promise<void> {
  const fields = wrapper.findAll('.webdav-field input')
  expect(fields).toHaveLength(3)
  await fields[0].setValue('https://dav.example/dav')
  await fields[1].setValue('u@example.com')
  await fields[2].setValue('p')
}

const validConfig = JSON.stringify({
  version: 3,
  nodes: {
    n1: { host: '10.0.0.1', port: 22, username: 'root', auth_type: 'password', auth_value: 'x' },
  },
  groups: ['prod'],
  shortcuts: [],
  settings: {},
})

/** stubDownload 拦住真实下载：happy-dom 不执行文件保存，只验证流程走通。 */
function stubDownload() {
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:config')
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  return {
    create,
    restore: () => {
      click.mockRestore()
      create.mockRestore()
      revoke.mockRestore()
    },
  }
}

describe('SettingsView WebDAV', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mockConfirm.mockResolvedValue(true)
    mockTest.mockResolvedValue(undefined)
    mockExport.mockResolvedValue(undefined)
    mockImport.mockResolvedValue(validConfig)
  })

  it('数据页按钮顺序与文案：备份/导入在前，WebDAV 两项在后；未配账号时不显示退出', async () => {
    const wrapper = mountSettings()
    await openData(wrapper)

    const buttons = dataButtons(wrapper)
    expect(buttons.map((b) => b.text())).toEqual([
      'settings.data.export',
      'settings.data.import',
      'settings.data.webdavExport',
      'settings.data.webdavImport',
    ])
    expect(buttons.some((b) => b.classes().includes('danger-button'))).toBe(false)

    // 产品文案：本地操作用「备份 / 导入」，WebDAV 说清楚方向
    expect(kh.settings.data.export).toBe('备份配置')
    expect(kh.settings.data.import).toBe('导入配置')
    expect(kh.settings.data.webdavExport).toBe('备份配置到 WebDAV')
    expect(kh.settings.data.webdavImport).toBe('导入 WebDAV 配置')

    wrapper.unmount()
  })

  it('未配置账号时，点 WebDAV 导出先弹账号框；测试成功才保存并继续导出', async () => {
    const wrapper = mountSettings()
    await openData(wrapper)
    await dataButtons(wrapper)[2].trigger('click')
    expect(wrapper.find('.webdav-dialog').exists()).toBe(true)

    await fillAccount(wrapper)
    await wrapper.find('.webdav-primary').trigger('click')
    await flushPromises()

    expect(mockTest).toHaveBeenCalledWith(account)
    expect(mockConfirm).toHaveBeenCalledWith('settings.data.webdavExportConfirm')
    expect(mockExport).toHaveBeenCalledTimes(1)
    expect(mockExport.mock.calls[0]![0]).toEqual(account)
    const config = JSON.parse(mockExport.mock.calls[0]![1] as string)
    expect(config.version).toBe(3)
    // 账号不写进配置文件
    expect(JSON.stringify(config)).not.toContain('u@example.com')
    expect(JSON.parse(localStorage.getItem(ACCOUNT_KEY)!)?.username).toBe('u@example.com')
    expect(wrapper.find('.webdav-dialog').exists()).toBe(false)

    wrapper.unmount()
  })

  it('连通性测试失败：保留弹窗、显示原因、不保存账号，也不执行原操作', async () => {
    mockTest.mockRejectedValueOnce(new Error('账号或密码不正确'))
    const wrapper = mountSettings()
    await openData(wrapper)
    await dataButtons(wrapper)[3].trigger('click')
    await fillAccount(wrapper)
    await wrapper.find('.webdav-primary').trigger('click')
    await flushPromises()

    expect(wrapper.find('.webdav-dialog').exists()).toBe(true)
    expect(wrapper.find('.webdav-error').text()).toContain('账号或密码不正确')
    expect(localStorage.getItem(ACCOUNT_KEY)).toBeNull()
    expect(mockImport).not.toHaveBeenCalled()

    wrapper.unmount()
  })

  it('已配置账号时点击 WebDAV 导入，先弹覆盖确认；直接导入后才写配置', async () => {
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account))
    const wrapper = mountSettings()
    await openData(wrapper)
    expect(dataButtons(wrapper)).toHaveLength(5)

    await dataButtons(wrapper)[3].trigger('click')
    await flushPromises()

    expect(wrapper.find('.webdav-dialog').exists()).toBe(false)
    expect(wrapper.find('.config-import-dialog').exists()).toBe(true)
    expect(wrapper.find('.config-import-message').text()).toBe('settings.data.importGuardWebdav')
    expect(mockImport).not.toHaveBeenCalled()

    await wrapper.find('.import-direct-button').trigger('click')
    await flushPromises()

    expect(mockImport).toHaveBeenCalledWith(account)
    expect(Object.values(useNodesStore().nodes)).toEqual([
      expect.objectContaining({ host: '10.0.0.1', username: 'root' }),
    ])
    expect(useNodesStore().groups).toEqual(['prod'])
    expect(useShortcutsStore().shortcuts).toEqual([])
    expect(mockHandleMsg).toHaveBeenCalledWith('settings.data.webdavImportSuccess')

    wrapper.unmount()
  })

  it('导入护栏选择先备份：先下载当前配置，再继续 WebDAV 导入', async () => {
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account))
    const download = stubDownload()
    const wrapper = mountSettings()
    await openData(wrapper)
    await dataButtons(wrapper)[3].trigger('click')
    await flushPromises()

    await wrapper.find('.import-backup-button').trigger('click')
    await flushPromises()

    expect(download.create).toHaveBeenCalledTimes(1)
    expect(mockHandleMsg).toHaveBeenCalledWith('settings.data.importBackupDone')
    expect(mockImport).toHaveBeenCalledWith(account)
    expect(wrapper.find('.config-import-dialog').exists()).toBe(false)

    download.restore()
    wrapper.unmount()
  })

  it('本地备份配置也要先确认，确认后下载并提示', async () => {
    const download = stubDownload()
    const wrapper = mountSettings()
    await openData(wrapper)
    await dataButtons(wrapper)[0].trigger('click')
    await flushPromises()

    expect(mockConfirm).toHaveBeenCalledWith('settings.data.backupConfirm')
    expect(download.create).toHaveBeenCalledTimes(1)
    expect(mockHandleMsg).toHaveBeenCalledWith('settings.data.backupSuccess')

    download.restore()
    wrapper.unmount()
  })

  it('本地导入先弹护栏，取消后不打开文件选择器', async () => {
    const wrapper = mountSettings()
    await openData(wrapper)
    await dataButtons(wrapper)[1].trigger('click')
    await flushPromises()

    expect(wrapper.find('.config-import-dialog').exists()).toBe(true)
    expect(wrapper.find('.config-import-message').text()).toBe('settings.data.importGuardFile')

    await wrapper.findAll('.config-import-actions button')[0]!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.config-import-dialog').exists()).toBe(false)

    wrapper.unmount()
  })

  it('WebDAV 备份确认取消后不上传', async () => {
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account))
    mockConfirm.mockResolvedValueOnce(false)
    const wrapper = mountSettings()
    await openData(wrapper)
    await dataButtons(wrapper)[2].trigger('click')
    await flushPromises()

    expect(mockConfirm).toHaveBeenCalledWith('settings.data.webdavExportConfirm')
    expect(mockExport).not.toHaveBeenCalled()

    wrapper.unmount()
  })

  it('异步导出在途时按钮显示 loading 文案并禁用', async () => {
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account))
    let finish: () => void = () => {}
    mockExport.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve }))
    const wrapper = mountSettings()
    await openData(wrapper)
    await dataButtons(wrapper)[2].trigger('click')
    await flushPromises()

    const exportButton = dataButtons(wrapper)[2]!
    expect(exportButton.text()).toBe('settings.data.webdavExporting')
    expect(exportButton.attributes('disabled')).toBeDefined()
    expect(exportButton.find('.loading-container').exists()).toBe(true)

    finish()
    await flushPromises()
    expect(dataButtons(wrapper)[2]!.text()).toBe('settings.data.webdavExport')
    expect(dataButtons(wrapper)[2]!.attributes('disabled')).toBeUndefined()

    wrapper.unmount()
  })

  it('退出 WebDAV 账号：按钮为主题红色，确认后清掉本地账号并隐藏按钮', async () => {
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify(account))
    const wrapper = mountSettings()
    await openData(wrapper)

    const logout = dataButtons(wrapper)[4]
    expect(logout.classes()).toContain('danger-button')
    await logout.trigger('click')
    await flushPromises()

    expect(mockConfirm).toHaveBeenCalledWith('settings.data.webdavLogoutConfirm')
    expect(localStorage.getItem(ACCOUNT_KEY)).toBeNull()
    expect(dataButtons(wrapper)).toHaveLength(4)
    expect(mockHandleMsg).toHaveBeenCalledWith('settings.data.webdavLogoutSuccess')

    wrapper.unmount()
  })
})
