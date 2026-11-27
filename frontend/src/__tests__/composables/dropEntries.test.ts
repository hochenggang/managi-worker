import { describe, it, expect } from 'vitest'
import {
  collectDroppedFiles, dirnameOf,
  type DropSource,
} from '@/composables/dropEntries'

/** 造一个 FileSystemFileEntry 的替身：只实现收集逻辑用到的 file()。 */
function fileEntry(name: string, payload: File | null): FileSystemEntry {
  return {
    isFile: true,
    isDirectory: false,
    name,
    file: (ok: (file: File) => void, fail: (error: DOMException) => void) => {
      if (payload) ok(payload)
      else fail(new DOMException('read failed'))
    },
  } as unknown as FileSystemEntry
}

/** 造一个目录条目：readEntries 第一次给 children，第二次给空数组（浏览器的分批语义）。 */
function dirEntry(name: string, children: FileSystemEntry[]): FileSystemEntry {
  let served = false
  return {
    isFile: false,
    isDirectory: true,
    name,
    createReader: () => ({
      readEntries: (ok: (entries: FileSystemEntry[]) => void) => {
        if (served) {
          ok([])
          return
        }
        served = true
        ok(children)
      },
    }),
  } as unknown as FileSystemEntry
}

function drop(items: FileSystemEntry[], files: File[] = []): DropSource {
  return {
    items: items.map((entry) => ({ webkitGetAsEntry: () => entry })),
    files,
  }
}

const txt = new File(['hello'], 'a.txt', { lastModified: 1 })
const png = new File(['png'], 'b.png', { lastModified: 2 })

describe('collectDroppedFiles', () => {
  it('目录递归展开，relativePath 保留层级', async () => {
    const root = dirEntry('docs', [
      fileEntry('a.txt', txt),
      dirEntry('img', [fileEntry('b.png', png)]),
    ])

    const result = await collectDroppedFiles(drop([root]))

    expect(result.files.map((item) => item.relativePath)).toEqual(['docs/a.txt', 'docs/img/b.png'])
    expect(result.files[0].file).toBe(txt)
    expect(result.truncated).toBe(false)
    expect(result.skipped).toBe(0)
  })

  it('超过条目上限即停止，并明确标记 truncated（不静默丢文件）', async () => {
    const root = dirEntry('docs', [fileEntry('a.txt', txt), fileEntry('b.png', png)])

    const result = await collectDroppedFiles(drop([root]), { maxFiles: 1 })

    expect(result.files).toHaveLength(1)
    expect(result.truncated).toBe(true)
  })

  it('超过深度上限的条目计入 skipped，其余照常收集', async () => {
    const root = dirEntry('docs', [dirEntry('deep', [fileEntry('a.txt', txt)])])

    const result = await collectDroppedFiles(drop([root]), { maxDepth: 0 })

    expect(result.files).toHaveLength(0)
    expect(result.skipped).toBe(1)
  })

  it('读不出来的文件计入 skipped，不中断后面的文件', async () => {
    const root = dirEntry('docs', [fileEntry('bad', null), fileEntry('a.txt', txt)])

    const result = await collectDroppedFiles(drop([root]))

    expect(result.files.map((item) => item.relativePath)).toEqual(['docs/a.txt'])
    expect(result.skipped).toBe(1)
  })

  it('不支持 webkitGetAsEntry 时退回 files 列表（拖入单文件仍可用）', async () => {
    const result = await collectDroppedFiles({ items: [], files: [txt, png] })

    expect(result.files.map((item) => item.relativePath)).toEqual(['a.txt', 'b.png'])
  })

  it('空输入不报错，也不产生条目', async () => {
    expect(await collectDroppedFiles(null)).toEqual({ files: [], skipped: 0, truncated: false })
  })
})

describe('dirnameOf', () => {
  it('有目录时返回目录，落在根时返回空串', () => {
    expect(dirnameOf('docs/a.txt')).toBe('docs')
    expect(dirnameOf('docs/img/b.png')).toBe('docs/img')
    expect(dirnameOf('a.txt')).toBe('')
  })
})
