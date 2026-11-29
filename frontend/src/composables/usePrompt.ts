// usePrompt：全局文本输入弹窗，替代原生 prompt()。
// 调用方 await prompt({ title, ... }) 得到去掉首尾空白的文本；取消返回 null。

import { ref } from 'vue'

export interface PromptOptions {
  title: string
  message?: string
  initialValue?: string
  placeholder?: string
  confirmText?: string
  cancelText?: string
  maxLength?: number
  validate?: (value: string) => string | null
}

interface PromptState {
  visible: boolean
  title: string
  message: string
  initialValue: string
  placeholder: string
  confirmText: string
  cancelText: string
  maxLength: number
  error: string
  validate: ((value: string) => string | null) | null
  resolver: ((value: string | null) => void) | null
}

const emptyState: PromptState = {
  visible: false,
  title: '',
  message: '',
  initialValue: '',
  placeholder: '',
  confirmText: '',
  cancelText: '',
  maxLength: 128,
  error: '',
  validate: null,
  resolver: null,
}

// 模块级单例：同一时间只允许一个输入框，和 ConfirmDialog 一样挂在 App 根节点
const state = ref<PromptState>({ ...emptyState })

export function usePrompt() {
  /** prompt 显示输入弹窗，返回用户确认后的文本（已 trim）；取消返回 null。 */
  function prompt(options: PromptOptions): Promise<string | null> {
    // 上一个输入框还开着时先按取消处理，避免 Promise 永远悬挂
    if (state.value.resolver) state.value.resolver(null)
    return new Promise((resolve) => {
      state.value = {
        visible: true,
        title: options.title,
        message: options.message ?? '',
        initialValue: options.initialValue ?? '',
        placeholder: options.placeholder ?? '',
        confirmText: options.confirmText ?? '',
        cancelText: options.cancelText ?? '',
        maxLength: options.maxLength ?? 128,
        error: '',
        validate: options.validate ?? null,
        resolver: resolve,
      }
    })
  }

  function clearError(): void {
    if (state.value.error) state.value.error = ''
  }

  function accept(value: string): void {
    if (!state.value.resolver) return
    const trimmed = value.trim()
    if (!trimmed) return
    const validation = state.value.validate?.(trimmed) ?? null
    if (validation) {
      state.value.error = validation
      return
    }
    const resolve = state.value.resolver
    state.value = { ...emptyState }
    resolve(trimmed)
  }

  function cancel(): void {
    if (!state.value.resolver) return
    const resolve = state.value.resolver
    state.value = { ...emptyState }
    resolve(null)
  }

  return { promptState: state, prompt, accept, cancel, clearError }
}
