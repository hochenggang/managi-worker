// 上传队列：一路 SFTP 通道上串行跑完一批拖入文件。
//
// 为什么必须串行：useSFTP 的字节流是单例（一路通道同时只允许一路传输），
// 并发上传只会互相顶掉。拖 20 个文件 = 一条可观察、可重试的流水线，不是 20 个并行的赌局。
//
// 失败不中断整批：单个文件失败只标在自己那一行，后续文件继续；
// 每个文件的重试交给 useSFTP（它知道 .part 续传与通道重连）。

import { computed, ref, watch, type Ref } from 'vue'
import { toErrorMessage } from '@/helper'
import { dirnameOf, type DroppedFile } from './dropEntries'

export type TransferStatus = 'queued' | 'uploading' | 'done' | 'failed'

/** 上传队列的一行：name 保留相对路径，用户能分清两个同名文件属于哪个目录。 */
export interface TransferItem {
  id: number
  name: string
  /** 远端目标目录（绝对路径）。 */
  dir: string
  file: File
  status: TransferStatus
  /** 0-100，仅 uploading/done 有意义。 */
  progress: number
  /** 文件总字节数；Tooltip 显示「已传 / 总量」与 ETA 时用。 */
  size: number
  /** 失败原因；status=failed 时必填。 */
  error: string
}

export interface UploadQueueOptions {
  /** 一次上传尝试；队列传 retries: 1，把「断线重连后从 .part 续传」交给它。 */
  upload: (dir: string, file: File, options: { retries: number }) => Promise<void>
  mkdir: (path: string) => Promise<void>
  /** 共享的上传进度：当前活动行的百分比从这里同步。 */
  progress: Ref<number>
}

export interface UploadBatchResult {
  total: number
  failed: number
}

export function useUploadQueue(options: UploadQueueOptions) {
  const items = ref<TransferItem[]>([])
  const busy = ref(false)
  const activeName = ref('')
  /** 本次页面里已经确认存在的远端目录：同一目录下 20 个文件只 mkdir 一次。 */
  const knownDirs = new Set<string>()

  let seq = 0
  let running: Promise<void> | null = null

  const doneCount = computed(() => items.value.filter((item) => item.status === 'done').length)
  const failedCount = computed(() => items.value.filter((item) => item.status === 'failed').length)
  const totalCount = computed(() => items.value.length)
  /** 当前正在写的那一行；Tooltip 的“活动文件”与字节详情都从这里取。 */
  const activeItem = computed(
    () => items.value.find((item) => item.status === 'uploading') ?? null,
  )
  const queuedItems = computed(() => items.value.filter((item) => item.status === 'queued'))
  const failedItems = computed(() => items.value.filter((item) => item.status === 'failed'))

  /** rows 是给紧凑视图用的「在跑的 + 一个排队 + 失败项」：成功的行留在计数里，不占版面。 */
  const rows = computed<TransferItem[]>(() => {
    const list = items.value
    const active = list.find((item) => item.status === 'uploading')
    const queued = active ? undefined : list.find((item) => item.status === 'queued')
    const failed = list.filter((item) => item.status === 'failed')
    return [active, queued, ...failed].filter((item): item is TransferItem => item !== undefined)
  })

  // 共享 progress 只属于当前正在上传的那一行；切行时由 drain 先清零。
  const stopProgress = watch(options.progress, (value) => {
    const active = items.value.find((item) => item.status === 'uploading')
    if (active) active.progress = value
  })

  /**
   * accept 把一批文件排进队列，返回这一批的失败数。
   *
   * 多个入口（拖入、文件选择）可能前后脚调用：后到的批次追加到同一条队列，
   * 等当前 drain 把新条目也取走才返回，不会出现两路同时往一条通道里写字节。
   */
  async function accept(files: DroppedFile[], baseDir: string): Promise<UploadBatchResult> {
    if (files.length === 0) return { total: 0, failed: 0 }
    const base = normalizeRemote(baseDir)
    knownDirs.add(base)
    for (const entry of files) {
      const name = entry.relativePath.replace(/^\/+/, '')
      items.value.push({
        id: ++seq,
        name,
        dir: joinRemote(base, dirnameOf(name)),
        file: entry.file,
        status: 'queued',
        progress: 0,
        size: entry.file.size,
        error: '',
      })
    }

    const failedBefore = failedCount.value
    while (items.value.some((item) => item.status === 'queued')) {
      if (!running) running = drain().finally(() => { running = null })
      await running
    }
    return { total: files.length, failed: failedCount.value - failedBefore }
  }

  async function drain(): Promise<void> {
    busy.value = true
    try {
      for (;;) {
        const item = items.value.find((row) => row.status === 'queued')
        if (!item) return
        item.status = 'uploading'
        item.progress = 0
        activeName.value = item.name
        try {
          // 先建目录（服务端 mkdir 是幂等的，这里再用 knownDirs 省掉重复往返）
          if (!knownDirs.has(item.dir)) {
            await options.mkdir(item.dir)
            knownDirs.add(item.dir)
          }
          await options.upload(item.dir, item.file, { retries: 1 })
          item.status = 'done'
          item.progress = 100
        } catch (error) {
          // 隔离单文件失败：后面排队的文件不该陪葬
          item.status = 'failed'
          item.error = toErrorMessage(error) || '上传失败'
        }
      }
    } finally {
      busy.value = false
      activeName.value = ''
    }
  }

  /** retryFailed 把失败行重新排回队列。
   *  用户改完权限/腾出磁盘后再点一下，不必重新拖一遍；`.part` 仍在，仍从断点续。 */
  async function retryFailed(): Promise<UploadBatchResult> {
    const failedItems = items.value.filter((item) => item.status === 'failed')
    if (failedItems.length === 0) return { total: 0, failed: 0 }
    for (const item of failedItems) {
      item.status = 'queued'
      item.progress = 0
      item.error = ''
    }
    const total = failedItems.length
    while (items.value.some((item) => item.status === 'queued')) {
      if (!running) running = drain().finally(() => { running = null })
      await running
    }
    return { total, failed: failedCount.value }
  }

  /** clear 清空队列。只在没有传输时允许：跑到一半把行删掉，用户就失去了进度。 */
  function clear(): void {
    if (busy.value) return
    items.value = []
    knownDirs.clear()
  }

  /** dispose 停掉进度监听（组件卸载用）。 */
  function dispose(): void {
    stopProgress()
  }

  return {
    items, rows, busy, activeName,
    activeItem, queuedItems, failedItems,
    doneCount, failedCount, totalCount,
    accept, retryFailed, clear, dispose,
  }
}

/** normalizeRemote 折叠重复斜杠、去掉尾斜杠，根路径保持 '/'。 */
function normalizeRemote(path: string): string {
  const collapsed = path.replace(/\/{2,}/g, '/')
  return collapsed.length > 1 && collapsed.endsWith('/') ? collapsed.slice(0, -1) : collapsed
}

/** joinRemote 把相对目录拼到远端基准目录下；相对目录为空时就是基准目录本身。 */
function joinRemote(base: string, relativeDir: string): string {
  if (!relativeDir) return base
  return base === '/' ? `/${relativeDir}` : `${base}/${relativeDir}`
}
