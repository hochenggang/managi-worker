import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectBrowserLanguage } from '@/locale'

function withLanguage(language: string | undefined) {
  vi.stubGlobal('navigator', {
    language,
    languages: language ? [language] : [],
  })
}

describe('detectBrowserLanguage', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('中文地区默认中文', () => {
    withLanguage('zh-CN')
    expect(detectBrowserLanguage()).toBe('zh')
    withLanguage('zh-TW')
    expect(detectBrowserLanguage()).toBe('zh')
  })

  it('非中文环境默认英文', () => {
    withLanguage('en-US')
    expect(detectBrowserLanguage()).toBe('en')
    withLanguage('fr-FR')
    expect(detectBrowserLanguage()).toBe('en')
  })

  it('没有语言信息时按英文处理', () => {
    withLanguage(undefined)
    expect(detectBrowserLanguage()).toBe('en')
  })
})
