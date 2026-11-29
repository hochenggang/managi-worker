import { beforeEach, describe, expect, it } from 'vitest'
import { usePrompt } from '@/composables/usePrompt'

describe('usePrompt', () => {
  beforeEach(() => {
    const { cancel } = usePrompt()
    cancel()
  })

  it('确认后返回去掉首尾空白的文本，并关闭弹窗', async () => {
    const { prompt, accept, promptState } = usePrompt()
    const pending = prompt({ title: 'Rename', initialValue: 'old' })
    expect(promptState.value.visible).toBe(true)
    expect(promptState.value.title).toBe('Rename')

    accept('  new name  ')
    await expect(pending).resolves.toBe('new name')
    expect(promptState.value.visible).toBe(false)
  })

  it('校验失败留在弹窗里，修正后可继续确认', async () => {
    const { prompt, accept, promptState } = usePrompt()
    const pending = prompt({
      title: 'Rename',
      validate: (value) => value === 'dup' ? 'already exists' : null,
    })

    accept('dup')
    expect(promptState.value.visible).toBe(true)
    expect(promptState.value.error).toBe('already exists')

    accept('fresh')
    await expect(pending).resolves.toBe('fresh')
  })

  it('取消返回 null，空输入不会被当作确认', async () => {
    const { prompt, accept, cancel } = usePrompt()
    const pending = prompt({ title: 'Rename' })
    accept('   ')
    cancel()
    await expect(pending).resolves.toBeNull()
  })
})
