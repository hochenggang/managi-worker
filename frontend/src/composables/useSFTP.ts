// useSFTP：一路文件管理标签 = 共享 /ws 上的一路 SFTP 通道。
//
// 目录操作走控制面（一问一答，靠 seq 关联），文件字节走数据面（分片帧 + FLAG_END）。
// 断线重连由枢纽负责：通道重开成功后把用户当前所在目录重新列出来即可。
// 文件内容一律走这条 WS（没有第二条 HTTP 通道），所以上传下载都设同一个 10MB 上限。

import { computed, ref, watch, type Ref } from 'vue'
import { uiStatus, useWSHub, type ChannelState } from './useWSHub'
import { handleError, toErrorMessage } from '@/helper'
import type { ErrorData, OpenResponse, OpenSFTP } from '@/protocol/ws'
import type { DownloadData, LSData, SFTPFile, UploadData } from '@/protocol/sftp'
import type { ApiNode } from '@/protocol/types'

// 单个文件的上传与下载上限，与后端 SFTPHandler.MAX_FILE_BYTES 保持一致。
// 下载会把整份文件读进内存再落盘，10MB 是「够用又不至于顶爆标签页」的分界。
export const MAX_FILE_BYTES = 10 * 1024 * 1024
// FLAG_END 空帧的载荷：只用来表达「写完了，请落定」。
const NO_BYTES = new Uint8Array(0)

export interface UploadOptions {
  /** 失败后的重试次数（不含首次）。服务端保留 .part 并从偏移续传，所以重试不是重头再来。 */
  retries?: number
  /** 每次重试前，等通道重连就绪的预算。 */
  retryTimeoutMs?: number
}

type StreamKind = 'upload' | 'download'

interface Stream {
  kind: StreamKind
  settle: (err: Error | null) => void
}

export function useSFTP(node: ApiNode) {
  const currentPath = ref('/')
  const files = ref<SFTPFile[]>([])
  // 首屏就是"正在连"，不是空文件夹：空列表和"还没读到"在界面上必须是两种状态。
  const loading = ref(true)
  /** 第一次 ls 成功之前都算"未就绪"：这期间的空列表不代表目录为空。 */
  const loaded = ref(false)
  /** 最近一次目录读取失败的原因，用于首屏失败时给出可重试的错误态。 */
  const loadError = ref<string | null>(null)
  const uploadProgress = ref(0)
  const downloadProgress = ref(0)
  // 进度详情的可观察状态：百分比只是概览，Tooltip 需要字节、速度与起点。
  const uploadBytes = ref(0)
  const uploadSize = ref(0)
  const uploadSpeed = ref(0)
  const downloadBytes = ref(0)
  const downloadSize = ref(0)
  const downloadStartedAt = ref(0)
  const downloadSpeed = ref(0)
  const downloadName = ref('download')

  const hub = useWSHub()
  // 一路通道同时只跑一路字节流（上传或下载）：交错两路只会得到内容错乱的文件，
  // 服务端同样按此假设（第二个 upload 请求会接管前一路）。
  let stream: Stream | null = null
  // 通道级错误的最近一次原文：上传循环在等窗口期间被叫醒时据此收手，
  // 否则会对着一条已被服务端中止、不会再回 ack 的通道继续发送。
  let streamErr: Error | null = null
  let chunks: Uint8Array[] = []
  let received = 0
  let expectedTotal = 0
  // 上传进度以服务端 ack 为准：ack 是「这一片已经写进 SFTP 句柄」的确认，
  // 比 frame() 返回只能说明“交给浏览器发送缓冲区”更接近真实落盘。
  let uploadOffset = 0
  let uploadAckBase = 0
  let uploadAttemptStartedAt = 0
  let openedOnce = false
  let hostKeyWarned = false
  /** 服务端报的起始目录：首屏读取失败后重试要回到它，而不是猜一个 '/'。 */
  let startPath = '/'

  const channel = hub.attach({
    openData: (): OpenSFTP => ({ kind: 'sftp', node }),
    onOpen: (resp: OpenResponse) => {
      // 首连信任（TOFU）是静默发生的，而这正是中间人最舒服的位置。
      // 把刚记下的指纹亮一次，让用户有机会核对；只提示一次，不反复打扰。
      if (resp.host_key?.recorded && !hostKeyWarned) {
        hostKeyWarned = true
        handleError(`首次连接已记录主机指纹 ${resp.host_key.fingerprint}，请核对是否与该服务器一致`)
      }
      // 首开用服务端报的 home：硬编码 '/' 会让没有根目录读权限的账号一进来就报错。
      // 重连后回到用户当前所在目录；但首屏还没读成功时要回 startPath（那次 home），
      // 不能因为 openedOnce 已经置位就退回占位的 '/'。
      const target = loaded.value
        ? currentPath.value
        : (openedOnce ? startPath : resp.home || '/')
      openedOnce = true
      startPath = target
      loadError.value = null
      list(target).catch((e) => handleError(toErrorMessage(e)))
    },
    onData: (payload, end) => {
      // 只接纳下载在跑时的帧：服务端在上传方向不该发数据帧，误投的丢掉。
      if (!stream || stream.kind !== 'download') return
      if (payload.byteLength) {
        if (received + payload.byteLength > MAX_FILE_BYTES) {
          failDownload(`文件超过 ${MAX_FILE_BYTES / 1024 / 1024}MB 下载上限`)
          return
        }
        chunks.push(payload)
        received += payload.byteLength
        downloadBytes.value = received
        downloadProgress.value = percent(received, expectedTotal)
        downloadSpeed.value = averageRate(received, downloadStartedAt.value)
      }
      if (!end) return
      // 数据已经全部收进内存：这一步只代表“接收完成”，浏览器保存是紧接着的异步动作。
      if (expectedTotal > 0) received = Math.max(received, expectedTotal)
      downloadBytes.value = received
      downloadProgress.value = 100
      downloadSpeed.value = averageRate(received, downloadStartedAt.value)
      triggerDownload(new Blob(chunks as BlobPart[]), downloadName.value)
      settleStream(null)
      resetDownload()
    },
    onNotify: (type, data) => {
      if (type === 'upload_end') {
        uploadProgress.value = 100
        if (uploadSize.value > 0) uploadBytes.value = uploadSize.value
        settleStream(null)
        return
      }
      if (type !== 'error') return
      const message = (data as ErrorData | undefined)?.message ?? 'SFTP 出错'
      // 通道级错误一律判给在途传输（写盘失败、下载被截断），否则调用方会一直等落定信号；
      // 没有传输在跑时才是真的没主的事，出声让用户看到。
      if (stream) {
        streamErr = new Error(message)
        settleStream(streamErr)
      } else {
        handleError(message)
        // 首屏还没读到目录时，把真实原因留给错误态，用户才知道该改密码还是查网络
        if (!loaded.value) {
          loading.value = false
          loadError.value = message
        }
      }
    },
  })

  // 上传进度跟着服务端 ack 走。ack 是累计值，且重连后从 0 重新计，
  // 所以每次 uploadOnce 都记录本轮基线；续传偏移单独加回，进度不会因为 .part 归零。
  const stopAckWatch = watch(channel.ackedBytes, (acked) => {
    if (!stream || stream.kind !== 'upload' || uploadSize.value <= 0) return
    const acknowledged = Math.max(0, acked - uploadAckBase)
    const done = Math.min(uploadSize.value, uploadOffset + acknowledged)
    uploadBytes.value = done
    uploadProgress.value = percent(done, uploadSize.value)
    uploadSpeed.value = averageRate(acknowledged, uploadAttemptStartedAt)
  })

  // 断线/通道重开：在途传输判失败。服务端保留了 .part，重连后重发同一文件即从续传点继续。
  const stopStateWatch = watch(channel.state, (s) => {
    if (s !== 'open') settleStream(new Error('连接已断开'))
    if (loaded.value) return
    // 首屏还没读到目录：通道在开就继续转圈，通道失败就换成可重试的错误态，
    // 不能把"正在连接"永远挂在屏幕上。
    if (s === 'opening') {
      loading.value = true
      loadError.value = null
    } else if (s === 'error') {
      loading.value = false
      // onNotify 可能已经把真实原因（密码错/目标不可达）写进来了，别用泛泛的一句话盖掉它
      if (!loadError.value) loadError.value = 'SFTP 通道打开失败，无法读取目录'
    }
  })

  // 链路层重试次数耗尽时通道会一直停在 opening；文件管理不能陪着无限转圈。
  const stopHubWatch = watch(hub.status, (s) => {
    if (loaded.value) return
    if (s === 'failed') {
      loading.value = false
      if (!loadError.value) loadError.value = 'WebSocket 连接失败，无法打开文件管理'
    }
  })

  const status = computed(() => uiStatus(hub.status.value, channel.state.value))

  // ===== 字节流占位 =====

  /** startStream 占用这路字节流并返回等待落定的 Promise。
   *  必须在发出请求前占位：响应之后数据帧可能先到，届时再无主就丢掉了。
   */
  function startStream(kind: StreamKind): Promise<void> {
    if (stream) throw new Error('上一个传输尚未完成')
    let settle: (err: Error | null) => void = () => {}
    const done = new Promise<void>((resolve, reject) => {
      settle = (err) => (err ? reject(err) : resolve())
    })
    // 失败常常是调用方自己抛出来的（那条路径上没人 await done）：先认领这里的 rejection，
    // 否则传输失败会附带一条无关的 unhandled rejection 噪声。
    done.catch(() => {})
    stream = { kind, settle }
    return done
  }

  /** settleStream 了结当前字节流：err 为空即成功落定。 */
  function settleStream(err: Error | null): void {
    const s = stream
    if (!s) return
    stream = null
    s.settle(err)
  }

  function resetDownload(): void {
    chunks = []
    received = 0
    expectedTotal = 0
    downloadName.value = 'download'
    downloadProgress.value = 0
    downloadBytes.value = 0
    downloadSize.value = 0
    downloadStartedAt.value = 0
    downloadSpeed.value = 0
  }

  function failDownload(message: string): void {
    resetDownload()
    settleStream(new Error(message))
  }

  // ===== 目录操作 =====

  // 同一路通道上连续翻目录时，先发的 ls 可能后回；只认最后一次请求的结果。
  let listSeq = 0

  async function list(path: string): Promise<void> {
    if (!path) throw new Error('路径不能为空')
    const seq = ++listSeq
    loading.value = true
    try {
      const d = await channel.request<LSData>('ls', { path })
      if (seq !== listSeq) return
      files.value = d?.files ?? []
      currentPath.value = d?.path || path
      loaded.value = true
      loadError.value = null
      // 服务端有条目上限。不说出来的话，用户会以为目录里就这么多东西。
      if (d?.truncated) handleError('目录条目过多，只显示了前一部分；请用终端查看全部')
    } catch (error) {
      // 旧请求的失败是上一页的事，不能覆盖新页面的列表与错误态。
      if (seq !== listSeq) return
      // 失败原因留给首屏错误态；已经加载过目录的，旧列表继续显示，由调用方弹通知。
      loadError.value = toErrorMessage(error)
      throw error
    } finally {
      if (seq === listSeq) loading.value = false
    }
  }

  async function mkdir(path: string): Promise<void> {
    await channel.request('mkdir', { path })
  }

  async function del(path: string): Promise<void> {
    await channel.request('rm', { path })
  }

  // ===== 上传：upload 请求 → 数据面分片 → FLAG_END 落定 → upload_end =====

  /**
   * upload 上传一个文件。
   *
   * 默认只尝试一次；`retries > 0` 时在链路类失败后等通道重连、再发一次同样的
   * beginUpload —— 服务端按 (size, mtime) 认出旧 .part，从已落盘的偏移继续。
   * 参数类失败（超限、切片非法）不重试：再试一次只会得到同一句错误。
   */
  async function upload(remoteDir: string, file: File, options: UploadOptions = {}): Promise<void> {
    // 与下载同一口径：超上限直接说清楚，不把 10MB 的文件切成几千片再被服务端拒绝。
    if (file.size > MAX_FILE_BYTES) {
      throw new Error(`文件 ${formatSize(file.size)}，超过上传上限 ${MAX_FILE_BYTES / 1024 / 1024}MB`)
    }
    const retries = Math.max(0, Math.floor(options.retries ?? 0))
    // 初始化本次统计；单次尝试的 ack 基线在 uploadOnce 里另记。
    uploadSize.value = file.size
    uploadBytes.value = 0
    uploadProgress.value = 0
    uploadSpeed.value = 0
    let lastError: Error | null = null
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) {
        // 断线后通道在后台重开；没它就发 beginUpload 只会拿到「通道尚未就绪」。
        await waitChannelOpen(channel.state, options.retryTimeoutMs ?? 20_000)
      }
      try {
        await uploadOnce(remoteDir, file)
        return
      } catch (error) {
        lastError = toError(error)
        if (attempt >= retries || !isRetryable(lastError)) throw lastError
      }
    }
    throw lastError ?? new Error('上传失败')
  }

  async function uploadOnce(remoteDir: string, file: File): Promise<void> {
    uploadProgress.value = 0
    streamErr = null
    const done = startStream('upload')
    try {
      const init = await channel.request<UploadData>('upload', {
        path: remoteDir,
        filename: file.name,
        size: file.size,
        // mtime 与 size 一起是 .part 的续传身份：服务端据此判断旧残片是否可续
        mtime: file.lastModified,
      })
      // 切片大小由服务端定（同时是它的单帧上限），客户端不自作主张
      const chunkSize = init?.chunk_size ?? 0
      if (!(chunkSize > 0)) throw new Error(`upload: 服务端给出非法切片大小 ${chunkSize}`)
      // offset 是服务端旧 .part 已落盘的字节；ack 只统计本轮新发出去的帧。
      uploadOffset = Math.max(0, init.offset ?? 0)
      uploadAckBase = channel.ackedBytes.value
      uploadAttemptStartedAt = Date.now()
      uploadBytes.value = Math.min(file.size, uploadOffset)
      uploadProgress.value = percent(uploadBytes.value, file.size)

      for (let pos = init.offset ?? 0; pos < file.size; pos += chunkSize) {
        const bytes = new Uint8Array(await file.slice(pos, pos + chunkSize).arrayBuffer())
        // 先等窗口腾出这片空间再发：慢链路下不会在浏览器里堆出无界发送队列
        await channel.waitAck(bytes.byteLength)
        // 等待期间通道被判死（如服务端积压中止）：就此收手，别对着死通道续发
        if (streamErr) throw streamErr
        if (!channel.frame(bytes)) throw new Error('连接已断开')
      }
      if (!channel.frame(NO_BYTES, true)) throw new Error('连接已断开')
      await done
    } catch (e) {
      settleStream(toError(e))
      throw e
    }
  }

  // ===== 下载：download 请求 → 数据面分片直到 FLAG_END =====

  /** download 下载一个远端文件。
   *  size 是列表里已知的大小：先判上限，超了就直接说清楚，不必开连接白跑一趟。
   *  服务端仍会自己再判一次（列表可能是旧的）。
   */
  async function download(remotePath: string, size?: number): Promise<void> {
    if (size !== undefined && size > MAX_FILE_BYTES) {
      throw new Error(`文件 ${formatSize(size)}，超过下载上限 ${MAX_FILE_BYTES / 1024 / 1024}MB`)
    }
    resetDownload()
    // 先用列表里的 size 占位，服务端响应后再以它报的 total 为准。
    downloadName.value = basename(remotePath)
    downloadSize.value = size && size > 0 ? size : 0
    downloadStartedAt.value = Date.now()
    const done = startStream('download')
    try {
      const d = await channel.request<DownloadData>('download', { path: remotePath })
      downloadName.value = d?.filename || basename(remotePath)
      expectedTotal = d?.total ?? size ?? 0
      downloadSize.value = expectedTotal
      downloadProgress.value = percent(received, expectedTotal)
      await done
    } catch (e) {
      settleStream(toError(e))
      resetDownload()
      throw e
    }
  }

  /** retry 首屏失败后的手动重试：通道已经开着就重新读目录，通道坏了就重开它。
   *  这条路径不重开标签页，也不会把已经可用的旧列表清空。 */
  function retry(): void {
    // 通道还在 opening 时通常已有重开在途；但整条链路重试耗尽（hub failed）时
    // 通道会一直卡在 opening，这时必须允许用户手动再连一次。
    if (channel.state.value === 'opening' && hub.status.value !== 'failed') return
    loadError.value = null
    loading.value = true
    if (channel.state.value === 'open') {
      list(loaded.value ? currentPath.value : startPath)
        .catch((e) => handleError(toErrorMessage(e)))
      return
    }
    channel.retry()
  }

  function close(): void {
    stopStateWatch()
    stopHubWatch()
    stopAckWatch()
    settleStream(new Error('文件管理已关闭'))
    channel.close()
  }

  return {
    currentPath, files, loading, loaded, loadError,
    uploadProgress, downloadProgress,
    uploadBytes, uploadSize, uploadSpeed,
    downloadName, downloadBytes, downloadSize, downloadSpeed,
    status, list, upload, download, mkdir, del, retry, close,
  }
}

/** percent 进度百分比：封顶 100（续传点与分片边界不总是对齐），总量未知时给 0。 */
function percent(done: number, total: number): number {
  return total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
}

/** averageRate 平均速度（字节/秒）。刚开始不足半秒时返回 0，避免 Tooltip 闪出荒谬的大数字。 */
function averageRate(bytes: number, startedAt: number): number {
  if (bytes <= 0 || startedAt <= 0) return 0
  const seconds = (Date.now() - startedAt) / 1000
  if (seconds < 0.5) return 0
  return bytes / seconds
}

/** waitChannelOpen 等通道重连就绪；已经就绪时立即返回。
 *  重试用它挡住「连接刚断就再发一次」——那时候 request 只会拿到「通道尚未就绪」。 */
function waitChannelOpen(state: Ref<ChannelState>, timeoutMs: number): Promise<void> {
  if (state.value === 'open') return Promise.resolve()
  if (state.value === 'error') return Promise.reject(new Error('通道打开失败，已停止重试'))
  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | null = null
    let stop: (() => void) | null = null
    const settle = (error?: Error): void => {
      if (timer) clearTimeout(timer)
      stop?.()
      if (error) reject(error)
      else resolve()
    }
    timer = setTimeout(() => settle(new Error('通道重连超时，已停止重试')), timeoutMs)
    stop = watch(state, (next) => {
      if (next === 'open') settle()
      else if (next === 'error') settle(new Error('通道打开失败，已停止重试'))
    })
  })
}

/** isRetryable 判断一次上传失败是否值得重试。
 *  链路/通道层的失败能靠重连 + .part 续传恢复；参数与上限类错误重试只会得到同一句话。 */
function isRetryable(error: Error): boolean {
  if (/超过上传上限|非法切片大小|上一个传输尚未完成|路径不能为空/.test(error.message)) return false
  return /连接|断开|通道|超时|会话不可用|未就绪|网络|socket|reset|closed|timeout/i.test(error.message)
}

/** formatSize 把字节数说成人能看懂的大小（与后端 formatMB 同口径）。 */
function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)}KB`
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`
}

function basename(p: string): string {
  return p.split('/').filter(Boolean).pop() ?? 'download'
}

function toError(e: unknown): Error {
  return e instanceof Error ? e : new Error(toErrorMessage(e))
}

function triggerDownload(blob: Blob, filename: string): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  URL.revokeObjectURL(a.href)
}
