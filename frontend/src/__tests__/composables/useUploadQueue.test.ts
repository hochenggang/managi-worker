import { describe, it, expect, vi } from 'vitest'
import { ref } from 'vue'
import { useUploadQueue } from '@/composables/useUploadQueue'

function fileOf(name: string): File {
  return new File([name], name, { lastModified: 7 })
}

describe('useUploadQueue', () => {
  it('按相对路径建目录，文件串行上传到各自目录', async () => {
    const upload = vi.fn(async (_dir: string, _file: File, _options: { retries: number }) => {})
    const mkdir = vi.fn(async (_path: string) => {})
    const progress = ref(0)
    const queue = useUploadQueue({ upload, mkdir, progress })

    const result = await queue.accept([
      { file: fileOf('a.txt'), relativePath: 'a.txt' },
      { file: fileOf('b.txt'), relativePath: 'docs/b.txt' },
      { file: fileOf('c.png'), relativePath: 'docs/img/c.png' },
    ], '/base')

    expect(result).toEqual({ total: 3, failed: 0 })
    // 同一目录只建一次；根目录不额外 mkdir
    expect(mkdir.mock.calls.map((call) => call[0])).toEqual(['/base/docs', '/base/docs/img'])
    expect(upload.mock.calls.map((call) => call[0])).toEqual(['/base', '/base/docs', '/base/docs/img'])
    // 串行：每一路都带「失败重试一次」，交给 useSFTP 的 .part 续传
    expect(upload.mock.calls.every((call) => call[2].retries === 1)).toBe(true)
    expect(queue.doneCount.value).toBe(3)
    expect(queue.busy.value).toBe(false)
  })

  it('单个文件失败只标自己，后续文件继续跑（不陪葬）', async () => {
    const upload = vi.fn(async (dir: string) => {
      if (dir === '/base') throw new Error('权限不足')
    })
    const mkdir = vi.fn(async () => {})
    const queue = useUploadQueue({ upload, mkdir, progress: ref(0) })

    const result = await queue.accept([
      { file: fileOf('a.txt'), relativePath: 'a.txt' },
      { file: fileOf('b.txt'), relativePath: 'docs/b.txt' },
    ], '/base')

    expect(result).toEqual({ total: 2, failed: 1 })
    expect(queue.failedCount.value).toBe(1)
    expect(queue.items.value[0]).toMatchObject({ status: 'failed', error: '权限不足' })
    expect(queue.rows.value.map((row) => row.name)).toEqual(['a.txt'])
    expect(queue.items.value[1]).toMatchObject({ status: 'done' })
  })

  it('进度只映射到当前活动行，完成后固定 100', async () => {
    const progress = ref(0)
    const upload = vi.fn(async () => {
      progress.value = 42
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    const queue = useUploadQueue({ upload, mkdir: vi.fn(async () => {}), progress })

    await queue.accept([{ file: fileOf('a.txt'), relativePath: 'a.txt' }], '/')

    expect(queue.items.value[0].progress).toBe(100)
  })

  it('retryFailed 把失败项重排回队列，成功后失败计数归零', async () => {
    const upload = vi.fn()
      .mockRejectedValueOnce(new Error('权限不足'))
      .mockResolvedValue(undefined)
    const queue = useUploadQueue({ upload, mkdir: vi.fn(async () => {}), progress: ref(0) })

    await queue.accept([{ file: fileOf('a.txt'), relativePath: 'a.txt' }], '/')
    expect(queue.failedCount.value).toBe(1)

    const result = await queue.retryFailed()

    expect(result).toEqual({ total: 1, failed: 0 })
    expect(queue.items.value[0]).toMatchObject({ status: 'done', error: '' })
  })

  it('忙碌时不允许清空面板（进度不能凭空消失）', async () => {
    const gate: { release: () => void } = { release: () => {} }
    const upload = vi.fn(() => new Promise<void>((resolve) => { gate.release = resolve }))
    const queue = useUploadQueue({ upload, mkdir: vi.fn(async () => {}), progress: ref(0) })

    const running = queue.accept([{ file: fileOf('a.txt'), relativePath: 'a.txt' }], '/')
    await Promise.resolve()
    expect(queue.busy.value).toBe(true)

    queue.clear()
    expect(queue.totalCount.value).toBe(1)

    gate.release()
    await running
    expect(queue.busy.value).toBe(false)
    queue.clear()
    expect(queue.totalCount.value).toBe(0)
  })
})
