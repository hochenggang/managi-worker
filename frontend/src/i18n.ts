// i18n：vue-i18n 配置，默认跟随浏览器语言。
// 用户保存过的语言由 App 在挂载前覆盖，这里只负责首帧的合理默认值。

import { createI18n } from 'vue-i18n'
import zh from './locales/zh.json'
import en from './locales/en.json'
import { detectBrowserLanguage } from './locale'

export const i18n = createI18n({
  legacy: false,
  globalInjection: true,
  locale: detectBrowserLanguage(),
  fallbackLocale: 'en',
  messages: { zh, en },
})
