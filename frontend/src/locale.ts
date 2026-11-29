// 界面语言探测：只有中文环境默认中文，其余一律英文。
// 用户主动在设置里选过的语言会持久化，优先级高于这里的探测结果。

export type AppLanguage = 'zh' | 'en'

/** detectBrowserLanguage 读取浏览器主语言；没有 navigator 时按英文处理。 */
export function detectBrowserLanguage(): AppLanguage {
  if (typeof navigator === 'undefined') return 'en'
  const language = navigator.language
    || (Array.isArray(navigator.languages) ? navigator.languages[0] : '')
    || ''
  return /^zh(?:[-_]|$)/i.test(language) ? 'zh' : 'en'
}
