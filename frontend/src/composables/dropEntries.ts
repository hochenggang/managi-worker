// 拖入内容的收集：把浏览器给的一堆条目变成「相对路径 + File」。
//
// 为什么单独一个文件：收集是纯输入处理（DataTransfer / FileSystemEntry），
// 队列是状态机（进度、失败、重试）。两者混在一起时，单元测试要么造一个
// 假 DataTransfer，要么造一个假上传通道，谁都测不干净。
//
// 一条硬约束：webkitGetAsEntry() 必须在 drop 事件同步阶段调用。事件返回之后
// 部分浏览器会清空 DataTransferItemList —— 这里的实现保证在第一个 await 之前
// 就把 entry 全部取出来。

/** 一个待上传项：file 是内容，relativePath 是它相对「拖入落点」的路径（dirname 可能为空）。 */
export interface DroppedFile {
  file: File
  relativePath: string
}

/** collectDroppedFiles 能接受的输入形状。
 *  用结构化类型而不是 DataTransfer：单测只需要给一个同样形状的普通对象。 */
export interface DropSource {
  readonly items?: ArrayLike<DropItem> | null
  readonly files?: ArrayLike<File> | null
}

export interface DropItem {
  webkitGetAsEntry?: () => FileSystemEntry | null
}

export interface DropCollectResult {
  files: DroppedFile[]
  /** 因为深度/条目上限被跳过的数量：静默丢弃会让用户以为传完了。 */
  skipped: number
  /** 达到条目上限后不再继续收集。 */
  truncated: boolean
}

export interface DropCollectLimits {
  maxFiles?: number
  maxDepth?: number
}

/** 一次拖入最多收多少文件：再多的树应当打包或分批，而不是把标签页排到卡死。 */
const MAX_DROP_FILES = 2000
/** 目录递归深度上限：挡住软链接环与异常深的目录树。 */
const MAX_DROP_DEPTH = 16

interface CollectState {
  files: DroppedFile[]
  skipped: number
  truncated: boolean
  maxFiles: number
  maxDepth: number
}

/**
 * collectDroppedFiles 收集拖入的文件与目录。
 *
 * 目录会展开成扁平列表，relativePath 保留目录层级（`docs/a/b.txt`），
 * 由调用方按层级建远端目录。不支持 webkitGetAsEntry 的环境退回 files 列表，
 * 此时拖入目录只会拿到其中的文件（浏览器自己的行为），不会报错。
 */
export async function collectDroppedFiles(
  source: DropSource | null | undefined,
  limits: DropCollectLimits = {},
): Promise<DropCollectResult> {
  const state: CollectState = {
    files: [],
    skipped: 0,
    truncated: false,
    maxFiles: Math.max(1, limits.maxFiles ?? MAX_DROP_FILES),
    maxDepth: Math.max(0, limits.maxDepth ?? MAX_DROP_DEPTH),
  }

  const entries = entriesOf(source)
  if (entries.length > 0) {
    for (const entry of entries) {
      if (state.truncated) break
      await walk(entry, '', 0, state)
    }
  } else {
    for (const file of Array.from(source?.files ?? [])) {
      if (state.files.length >= state.maxFiles) {
        state.truncated = true
        break
      }
      state.files.push({ file, relativePath: file.name })
    }
  }

  return { files: state.files, skipped: state.skipped, truncated: state.truncated }
}

/** entriesOf 同步取出全部 entry：晚一步取，DataTransferItemList 可能已经空了。 */
function entriesOf(source: DropSource | null | undefined): FileSystemEntry[] {
  const items = source?.items
  if (!items) return []
  const entries: FileSystemEntry[] = []
  for (const item of Array.from(items)) {
    try {
      const entry = item.webkitGetAsEntry?.()
      if (entry) entries.push(entry)
    } catch {
      // 个别浏览器对非文件条目抛异常：交给 files 兜底，不因此整次拖入失败
    }
  }
  return entries
}

/** walk 递归一个 entry。目录读空即止；每轮 readEntries 最多给 100 条，必须循环读。 */
async function walk(
  entry: FileSystemEntry,
  prefix: string,
  depth: number,
  state: CollectState,
): Promise<void> {
  if (state.truncated) return
  if (state.files.length >= state.maxFiles) {
    state.truncated = true
    return
  }
  if (depth > state.maxDepth) {
    state.skipped += 1
    return
  }

  if (entry.isFile) {
    const file = await readFileEntry(entry as FileSystemFileEntry)
    if (!file) {
      state.skipped += 1
      return
    }
    if (state.files.length >= state.maxFiles) {
      state.truncated = true
      return
    }
    state.files.push({ file, relativePath: prefix + file.name })
    return
  }

  if (!entry.isDirectory) {
    state.skipped += 1
    return
  }

  const reader = (entry as FileSystemDirectoryEntry).createReader()
  const childPrefix = `${prefix}${entry.name}/`
  for (;;) {
    const batch = await readBatch(reader)
    if (batch.length === 0) return
    for (const child of batch) {
      await walk(child, childPrefix, depth + 1, state)
      if (state.truncated) return
    }
  }
}

/** readFileEntry 把 FileSystemFileEntry 读成 File；读失败算跳过，不中断整次拖入。 */
function readFileEntry(entry: FileSystemFileEntry): Promise<File | null> {
  return new Promise((resolve) => {
    try {
      entry.file(
        (file) => resolve(file),
        () => resolve(null),
      )
    } catch {
      resolve(null)
    }
  })
}

/** readBatch 读一轮目录；出错按「读完了」处理，已经收下的文件仍然可用。 */
function readBatch(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve) => {
    try {
      reader.readEntries(
        (entries) => resolve(entries),
        () => resolve([]),
      )
    } catch {
      resolve([])
    }
  })
}

/** dirnameOf 取相对路径的目录部分（`a/b.txt` → `a`，`b.txt` → ''）。
 *  路径分隔符只可能是 '/'：由 webkitRelativePath 与 File.name 拼出。 */
export function dirnameOf(relativePath: string): string {
  const index = relativePath.lastIndexOf('/')
  return index < 0 ? '' : relativePath.slice(0, index)
}
