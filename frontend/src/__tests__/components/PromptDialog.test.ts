import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import PromptDialog from '@/components/PromptDialog.vue'
import { usePrompt } from '@/composables/usePrompt'

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

describe('PromptDialog', () => {
  beforeEach(() => {
    usePrompt().cancel()
  })

  it('打开后预填并全选旧值，提交返回 trim 后的文本', async () => {
    const wrapper = mount(PromptDialog)
    const { prompt } = usePrompt()
    const pending = prompt({ title: 'Rename', initialValue: 'old', confirmText: 'common.confirm' })
    await flushPromises()

    const input = wrapper.find('input')
    expect((input.element as HTMLInputElement).value).toBe('old')

    await input.setValue('  new name  ')
    await wrapper.find('form').trigger('submit')
    await expect(pending).resolves.toBe('new name')
    expect(wrapper.find('.prompt-dialog').exists()).toBe(false)

    wrapper.unmount()
  })

  it('校验失败时留在弹窗里显示原因，修正后可以继续', async () => {
    const wrapper = mount(PromptDialog)
    const { prompt } = usePrompt()
    const pending = prompt({
      title: 'Rename',
      validate: (value) => value === 'dup' ? 'already exists' : null,
    })
    await flushPromises()

    await wrapper.find('input').setValue('dup')
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(wrapper.find('.prompt-error').text()).toBe('already exists')
    expect(wrapper.find('.prompt-dialog').exists()).toBe(true)

    await wrapper.find('input').setValue('fresh')
    await wrapper.find('form').trigger('submit')
    await expect(pending).resolves.toBe('fresh')

    wrapper.unmount()
  })
})
