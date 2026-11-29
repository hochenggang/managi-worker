import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { ref, nextTick } from 'vue'
import Finder from '@/components/Finder.vue'
import type { ApiNode } from '@/protocol/types'
import type { ConnectionStatus } from '@/composables/useWSHub'

// 持有 useSFTP 返回的响应式引用，供测试中控制状态
const mockCurrentPath = ref('/')
const mockFiles = ref<any[]>([])
const mockLoading = ref(false)
const mockLoaded = ref(true)
const mockLoadError = ref<string | null>(null)
const mockUploadProgress = ref(0)
const mockDownloadProgress = ref(0)
const mockUploadBytes = ref(0)
const mockUploadSize = ref(0)
const mockUploadSpeed = ref(0)
const mockDownloadName = ref('download')
const mockDownloadBytes = ref(0)
const mockDownloadSize = ref(0)
const mockDownloadSpeed = ref(0)
const mockStatus = ref<ConnectionStatus>('connected')
const mockList = vi.fn(() => Promise.resolve())
const mockUpload = vi.fn((_dir: string, _file: File, _options?: { retries?: number }) => Promise.resolve())
const mockDownload = vi.fn(() => Promise.resolve())
const mockMkdir = vi.fn(() => Promise.resolve())
const mockDel = vi.fn(() => Promise.resolve())
const mockRetry = vi.fn()
const mockClose = vi.fn()

vi.mock('@/composables/useSFTP', () => ({
  useSFTP: () => ({
    currentPath: mockCurrentPath,
    files: mockFiles,
    loading: mockLoading,
    loaded: mockLoaded,
    loadError: mockLoadError,
    uploadProgress: mockUploadProgress,
    downloadProgress: mockDownloadProgress,
    uploadBytes: mockUploadBytes,
    uploadSize: mockUploadSize,
    uploadSpeed: mockUploadSpeed,
    downloadName: mockDownloadName,
    downloadBytes: mockDownloadBytes,
    downloadSize: mockDownloadSize,
    downloadSpeed: mockDownloadSpeed,
    status: mockStatus,
    list: mockList,
    upload: mockUpload,
    download: mockDownload,
    mkdir: mockMkdir,
    del: mockDel,
    retry: mockRetry,
    close: mockClose,
  }),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

vi.mock('@/helper', () => ({
  handleError: vi.fn(),
  handleMsg: vi.fn(),
  toErrorMessage: (value: unknown) => (value instanceof Error ? value.message : String(value)),
}))

vi.mock('@/components/CirclePercent.vue', () => ({
  default: {
    name: 'CirclePercent',
    props: ['percent'],
    template: '<div class="circle-percent" />',
  },
}))

vi.mock('@/components/Tooltip.vue', () => ({
  default: {
    name: 'Tooltip',
    props: ['visible', 'x', 'y', 'width'],
    template: '<div v-if="visible" class="ui-tooltip"><slot /></div>',
  },
}))

const node: ApiNode = {
  name: 'n1',
  host: '1.2.3.4',
  port: 22,
  username: 'root',
  auth_type: 'password',
  auth_value: 'pwd',
}

function mountFinder() {
  return mount(Finder, { props: { node } })
}

describe('Finder', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockCurrentPath.value = '/'
    mockFiles.value = []
    mockLoading.value = false
    mockLoaded.value = true
    mockLoadError.value = null
    mockUploadProgress.value = 0
    mockDownloadProgress.value = 0
    mockUploadBytes.value = 0
    mockUploadSize.value = 0
    mockUploadSpeed.value = 0
    mockDownloadName.value = 'download'
    mockDownloadBytes.value = 0
    mockDownloadSize.value = 0
    mockDownloadSpeed.value = 0
    mockStatus.value = 'connected'
    mockList.mockResolvedValue(undefined)
  })

  // navigateTo 不再产生双斜杠路径
  describe('path navigation (B17 fix)', () => {
    it('navigateTo builds normalized path without double slashes', async () => {
      mockCurrentPath.value = '/foo/bar'
      const wrapper = mountFinder()
      await nextTick()
      // currentPathParts = ['/', 'foo/', 'bar/']
      // 点击 index=1 应导航到 /foo（原 bug 产生 //foo/）
      const pathParts = wrapper.findAll('.path-part')
      expect(pathParts.length).toBe(3)
      await pathParts[1].trigger('click')
      expect(mockList).toHaveBeenCalledWith('/foo')
    })

    it('navigateTo to root stays /', async () => {
      mockCurrentPath.value = '/foo/bar'
      const wrapper = mountFinder()
      await nextTick()
      const pathParts = wrapper.findAll('.path-part')
      await pathParts[0].trigger('click')
      expect(mockList).toHaveBeenCalledWith('/')
    })

    it('navigateTo to leaf stays full path', async () => {
      mockCurrentPath.value = '/foo/bar'
      const wrapper = mountFinder()
      await nextTick()
      const pathParts = wrapper.findAll('.path-part')
      await pathParts[2].trigger('click')
      expect(mockList).toHaveBeenCalledWith('/foo/bar')
    })

    it('navigateUp from /foo/bar goes to /foo', async () => {
      mockCurrentPath.value = '/foo/bar'
      // 需至少一个文件，v-else 分支才渲染 ".." 返回项
      mockFiles.value = [{ filename: 'a.txt', size: 1, is_dir: false, mtime: 0 }]
      const wrapper = mountFinder()
      await nextTick()
      // 双击 ".." 返回上级（第一个 .file-item.directory 是 ".."）
      const upDir = wrapper.find('.file-item.directory')
      await upDir.trigger('dblclick')
      expect(mockList).toHaveBeenCalledWith('/foo')
    })

    it('navigateUp from /foo goes to /', async () => {
      mockCurrentPath.value = '/foo'
      mockFiles.value = [{ filename: 'a.txt', size: 1, is_dir: false, mtime: 0 }]
      const wrapper = mountFinder()
      await nextTick()
      const upDir = wrapper.find('.file-item.directory')
      await upDir.trigger('dblclick')
      expect(mockList).toHaveBeenCalledWith('/')
    })

    it('navigateUp handles trailing slash correctly', async () => {
      // 服务端若返回带尾斜杠的路径，navigateUp 不应错算层级。
      // 旧 bug：/foo/bar/ → split/slice(0,-1)/join → /foo/bar（同级，错误）。
      // 修复后：先 normalize 去尾斜杠 → /foo/bar → pop → /foo（正确父级）。
      mockCurrentPath.value = '/foo/bar/'
      mockFiles.value = [{ filename: 'a.txt', size: 1, is_dir: false, mtime: 0 }]
      const wrapper = mountFinder()
      await nextTick()
      const upDir = wrapper.find('.file-item.directory')
      await upDir.trigger('dblclick')
      expect(mockList).toHaveBeenCalledWith('/foo')
    })

    it('getFullPath normalizes double slashes', async () => {
      mockCurrentPath.value = '/foo/'
      mockFiles.value = [
        { filename: 'test.txt', size: 10, is_dir: false, mtime: 0 },
      ]
      const wrapper = mountFinder()
      await nextTick()
      // 选中文件后状态栏显示完整路径，应无双斜杠
      const fileItem = wrapper.findAll('.file-item').find((el) => !el.classes('directory'))
      await fileItem!.trigger('click')
      const statusInfo = wrapper.find('.status-info').text()
      expect(statusInfo).toContain('/foo/test.txt')
      expect(statusInfo).not.toContain('//')
    })
  })

  // SFTP 连接状态在状态栏显示
  describe('connection status UI (B23 fix)', () => {
    it('shows connected status text', async () => {
      mockStatus.value = 'connected'
      const wrapper = mountFinder()
      await nextTick()
      const statusEl = wrapper.find('.sftp-status')
      expect(statusEl.exists()).toBe(true)
      expect(statusEl.text()).toBe('finder.connected')
      expect(statusEl.classes()).toContain('connected')
    })

    it('shows reconnecting status text', async () => {
      mockStatus.value = 'reconnecting'
      const wrapper = mountFinder()
      await nextTick()
      const statusEl = wrapper.find('.sftp-status')
      expect(statusEl.exists()).toBe(true)
      expect(statusEl.text()).toBe('finder.reconnecting')
      expect(statusEl.classes()).toContain('connecting')
    })

    it('shows failed status with red class', async () => {
      mockStatus.value = 'failed'
      const wrapper = mountFinder()
      await nextTick()
      const statusEl = wrapper.find('.sftp-status')
      expect(statusEl.classes()).toContain('failed')
    })

    it('hides status when idle', async () => {
      mockStatus.value = 'idle'
      const wrapper = mountFinder()
      await nextTick()
      expect(wrapper.find('.sftp-status').exists()).toBe(false)
    })

    it('updates status reactively', async () => {
      mockStatus.value = 'connected'
      const wrapper = mountFinder()
      await nextTick()
      expect(wrapper.find('.sftp-status').text()).toBe('finder.connected')
      mockStatus.value = 'reconnecting'
      await nextTick()
      expect(wrapper.find('.sftp-status').text()).toBe('finder.reconnecting')
    })
  })

  // 路径编辑模式：点击 path-navigator 缝隙切换为 input
  describe('path edit mode', () => {
    it('clicking path-navigator container enters edit mode with input', async () => {
      mockCurrentPath.value = '/foo/bar'
      const wrapper = mountFinder()
      await nextTick()
      // 初始状态：显示 parts，无 input
      expect(wrapper.find('.path-input').exists()).toBe(false)
      expect(wrapper.findAll('.path-part').length).toBe(3)
      // 点击 path-navigator 容器（非 part）
      await wrapper.find('.path-navigator').trigger('click')
      await nextTick()
      // 进入编辑模式：显示 input，parts 消失
      expect(wrapper.find('.path-input').exists()).toBe(true)
      expect(wrapper.findAll('.path-part').length).toBe(0)
    })

    it('input is pre-filled with normalized current path', async () => {
      mockCurrentPath.value = '/foo/bar/'
      const wrapper = mountFinder()
      await nextTick()
      await wrapper.find('.path-navigator').trigger('click')
      await nextTick()
      const input = wrapper.find('.path-input').element as HTMLInputElement
      // 尾斜杠应被 normalize 去除
      expect(input.value).toBe('/foo/bar')
    })

    it('Enter commits path and calls list', async () => {
      mockCurrentPath.value = '/foo/bar'
      const wrapper = mountFinder()
      await nextTick()
      await wrapper.find('.path-navigator').trigger('click')
      await nextTick()
      // 修改路径
      const input = wrapper.find('.path-input')
      await input.setValue('/foo/baz')
      await input.trigger('keyup.enter')
      await nextTick()
      expect(mockList).toHaveBeenCalledWith('/foo/baz')
      // 提交后恢复 parts 模式
      expect(wrapper.find('.path-input').exists()).toBe(false)
      expect(wrapper.findAll('.path-part').length).toBe(3)
    })

    it('Escape cancels edit without calling list', async () => {
      mockCurrentPath.value = '/foo/bar'
      const wrapper = mountFinder()
      await nextTick()
      await wrapper.find('.path-navigator').trigger('click')
      await nextTick()
      const input = wrapper.find('.path-input')
      await input.setValue('/foo/baz')
      await input.trigger('keyup.esc')
      await nextTick()
      expect(mockList).not.toHaveBeenCalled()
      // 取消后恢复 parts 模式
      expect(wrapper.find('.path-input').exists()).toBe(false)
      expect(wrapper.findAll('.path-part').length).toBe(3)
    })

    it('Enter with unchanged path does not call list', async () => {
      mockCurrentPath.value = '/foo/bar'
      const wrapper = mountFinder()
      await nextTick()
      await wrapper.find('.path-navigator').trigger('click')
      await nextTick()
      // 不修改路径直接回车
      await wrapper.find('.path-input').trigger('keyup.enter')
      await nextTick()
      expect(mockList).not.toHaveBeenCalled()
      expect(wrapper.find('.path-input').exists()).toBe(false)
    })

    it('clicking a path-part still navigates without entering edit mode', async () => {
      mockCurrentPath.value = '/foo/bar'
      const wrapper = mountFinder()
      await nextTick()
      const pathParts = wrapper.findAll('.path-part')
      await pathParts[1].trigger('click')
      await nextTick()
      // part 点击触发 navigateTo，不触发 enterPathEditMode
      expect(mockList).toHaveBeenCalledWith('/foo')
      expect(wrapper.find('.path-input').exists()).toBe(false)
    })
  })

  describe('drag and drop upload', () => {
    it('拖动文件时显示落点提示，松手后按当前目录排队上传', async () => {
      mockCurrentPath.value = '/foo'
      const wrapper = mountFinder()
      await nextTick()

      await wrapper.find('.file-manager').trigger('dragenter', {
        dataTransfer: { types: ['Files'] },
      })
      await nextTick()
      expect(wrapper.find('.drop-overlay').exists()).toBe(true)
      expect(wrapper.find('.drop-overlay').text()).toContain('finder.drop.title')

      const file = new File(['x'], 'a.txt', { lastModified: 3 })
      await wrapper.find('.file-manager').trigger('drop', {
        dataTransfer: { types: ['Files'], files: [file], items: [] },
      })
      await flushPromises()

      // 落点是松手那一刻的目录；队列给每一路带 retries: 1（断线后从 .part 续传）
      expect(mockUpload).toHaveBeenCalledTimes(1)
      expect(mockUpload.mock.calls[0][0]).toBe('/foo')
      expect(mockUpload.mock.calls[0][1]).toMatchObject({ name: 'a.txt', size: 1 })
      expect(mockUpload.mock.calls[0][2]).toEqual({ retries: 1 })
      expect(wrapper.find('.drop-overlay').exists()).toBe(false)
      // 传输面板已移除：文件列表不再被上传进度侵占，进度只在悬停图标时出现
      expect(wrapper.find('.transfer-panel').exists()).toBe(false)
      expect(wrapper.find('.ui-tooltip').exists()).toBe(false)
      expect(mockList).toHaveBeenCalledWith('/foo')

      wrapper.unmount()
    })

    it('单个文件上传失败时在悬停提示里显示失败原因与重试入口', async () => {
      mockCurrentPath.value = '/foo'
      mockUpload.mockRejectedValueOnce(new Error('权限不足'))
      const wrapper = mountFinder()
      await nextTick()

      await wrapper.find('.file-manager').trigger('drop', {
        dataTransfer: {
          types: ['Files'],
          files: [new File(['x'], 'a.txt', { lastModified: 3 })],
          items: [],
        },
      })
      await flushPromises()

      expect(wrapper.find('.transfer-panel').exists()).toBe(false)
      await wrapper.find('.upload-tip-anchor').trigger('mouseenter')
      await nextTick()

      const tip = wrapper.find('.ui-tooltip')
      expect(tip.exists()).toBe(true)
      expect(tip.text()).toContain('a.txt')
      expect(tip.text()).toContain('权限不足')
      // 失败项可以手动重试，不必重新拖一遍
      expect(tip.text()).toContain('finder.transfer.retry')

      wrapper.unmount()
    })

    it('重试失败项时按钮显示忙碌态，直到整批重试结束', async () => {
      mockCurrentPath.value = '/foo'
      mockUpload.mockRejectedValueOnce(new Error('权限不足'))
      let release!: () => void
      mockUpload.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve }))
      const wrapper = mountFinder()
      await nextTick()

      await wrapper.find('.file-manager').trigger('drop', {
        dataTransfer: {
          types: ['Files'],
          files: [new File(['x'], 'a.txt', { lastModified: 3 })],
          items: [],
        },
      })
      await flushPromises()
      await wrapper.find('.upload-tip-anchor').trigger('mouseenter')
      await nextTick()

      await wrapper.find('.tip-action').trigger('click')
      await nextTick()
      expect(wrapper.find('.tip-action').text()).toContain('finder.transfer.retrying')
      expect(wrapper.find('.tip-action').attributes('aria-busy')).toBe('true')

      release()
      await flushPromises()
      wrapper.unmount()
    })

    it('上传中悬停上传图标显示实时字节进度，而不是只显示百分比', async () => {
      mockCurrentPath.value = '/foo'
      let release!: () => void
      mockUpload.mockImplementationOnce(() => new Promise<void>((resolve) => { release = resolve }))
      const wrapper = mountFinder()
      await nextTick()

      await wrapper.find('.file-manager').trigger('drop', {
        dataTransfer: {
          types: ['Files'],
          files: [new File([new Uint8Array(10)], 'a.bin', { lastModified: 3 })],
          items: [],
        },
      })
      await flushPromises()

      mockUploadProgress.value = 40
      mockUploadBytes.value = 4
      mockUploadSize.value = 10
      mockUploadSpeed.value = 1024
      await nextTick()

      await wrapper.find('.upload-tip-anchor').trigger('mouseenter')
      await nextTick()
      const tip = wrapper.find('.ui-tooltip')
      expect(tip.exists()).toBe(true)
      expect(tip.text()).toContain('40%')
      expect(tip.text()).toContain('4 B / 10 B')
      expect(tip.text()).toContain('finder.transfer.speed')

      release()
      await flushPromises()
      wrapper.unmount()
    })

    it('拖文本不算文件拖入：不出现遮罩，也不会触发上传', async () => {
      const wrapper = mountFinder()
      await nextTick()

      await wrapper.find('.file-manager').trigger('dragenter', {
        dataTransfer: { types: ['text/plain'] },
      })
      await nextTick()

      expect(wrapper.find('.drop-overlay').exists()).toBe(false)
      expect(mockUpload).not.toHaveBeenCalled()

      wrapper.unmount()
    })
  })

  // 首屏状态 & 右键菜单：空列表 ≠ 空目录，右键要能落到文件/文件夹/空白三种目标
  describe('initial loading and context menu', () => {
    const file = (filename: string, is_dir = false) => ({
      filename, size: 1, mode: '', is_dir, mtime: 0,
    })

    function menuLabels(): string[] {
      return Array.from(document.body.querySelectorAll('.context-menu-item'))
        .map((el) => el.textContent?.trim() ?? '')
    }

    function rightClick(el: Element): MouseEvent {
      const event = new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: 10, clientY: 10,
      })
      el.dispatchEvent(event)
      return event
    }

    it('首屏加载中显示转圈而不是空文件夹', async () => {
      mockLoaded.value = false
      mockLoading.value = true
      const wrapper = mountFinder()
      await nextTick()

      expect(wrapper.find('.loading-spinner').exists()).toBe(true)
      expect(wrapper.find('.loading').text()).toContain('finder.connecting')
      expect(wrapper.find('.empty-folder').exists()).toBe(false)

      wrapper.unmount()
    })

    it('首屏读取失败显示原因和重试按钮，不会永远转圈', async () => {
      mockLoaded.value = false
      mockLoading.value = false
      mockLoadError.value = 'permission denied'
      const wrapper = mountFinder()
      await nextTick()

      expect(wrapper.find('.load-error').text()).toContain('finder.loadFailed')
      expect(wrapper.find('.load-error').text()).toContain('permission denied')
      await wrapper.find('.load-error button').trigger('click')
      expect(mockRetry).toHaveBeenCalled()

      wrapper.unmount()
    })

    it('目录未就绪时拖入不显示遮罩、也不会把文件传到占位路径', async () => {
      mockLoaded.value = false
      mockLoading.value = true
      const wrapper = mountFinder()
      await nextTick()

      await wrapper.find('.file-manager').trigger('dragenter', {
        dataTransfer: { types: ['Files'] },
      })
      await nextTick()
      expect(wrapper.find('.drop-overlay').exists()).toBe(false)

      await wrapper.find('.file-manager').trigger('drop', {
        dataTransfer: {
          types: ['Files'],
          files: [new File(['x'], 'a.txt', { lastModified: 3 })],
          items: [],
        },
      })
      await flushPromises()
      expect(mockUpload).not.toHaveBeenCalled()

      wrapper.unmount()
    })

    it('空白处右键：拦掉浏览器菜单，给出刷新/新建/上传', async () => {
      const wrapper = mountFinder()
      await nextTick()

      const event = rightClick(wrapper.find('.file-manager').element)
      await nextTick()

      expect(event.defaultPrevented).toBe(true)
      expect(menuLabels()).toEqual([
        'finder.menu.refresh', 'finder.menu.newFolder', 'finder.menu.upload',
      ])

      wrapper.unmount()
    })

    it('文件右键：选中该行并给出下载/复制路径/删除', async () => {
      mockFiles.value = [file('a.txt')]
      const wrapper = mountFinder()
      await nextTick()

      const rows = wrapper.findAll('.file-item')
      // 第一行是 ".." 占位，真实文件从第二行开始
      rightClick(rows[1].element)
      await nextTick()

      expect(rows[1].classes()).toContain('selected')
      expect(menuLabels()).toEqual([
        'finder.menu.download', 'finder.menu.copyPath', 'finder.menu.delete',
      ])

      wrapper.unmount()
    })

    it('文件夹右键：给出打开而不是下载，点打开进入该目录', async () => {
      mockFiles.value = [file('sub', true)]
      const wrapper = mountFinder()
      await nextTick()

      rightClick(wrapper.findAll('.file-item')[1].element)
      await nextTick()
      expect(menuLabels()[0]).toBe('finder.menu.open')

      const open = Array.from(document.body.querySelectorAll('.context-menu-item'))
        .find((el) => el.textContent?.trim() === 'finder.menu.open') as HTMLElement
      open.click()
      await flushPromises()

      expect(mockList).toHaveBeenCalledWith('/sub')
      wrapper.unmount()
    })

    it('输入框保留原生右键菜单，否则没法粘贴路径', async () => {
      const wrapper = mountFinder()
      await nextTick()

      await wrapper.find('.path-navigator').trigger('click')
      await nextTick()
      const input = wrapper.find('.path-input').element
      const event = rightClick(input)

      expect(event.defaultPrevented).toBe(false)
      expect(menuLabels()).toEqual([])

      wrapper.unmount()
    })
  })
})

