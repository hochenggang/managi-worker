import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import Tooltip from '@/components/Tooltip.vue'

describe('Tooltip', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('visible=false 时不渲染浮层', () => {
    mount(Tooltip, {
      props: { visible: false, x: 10, y: 10 },
      slots: { default: '<div class="content">detail</div>' },
      attachTo: document.body,
    })
    expect(document.querySelector('.ui-tooltip')).toBeNull()
  })

  it('可见时把内容 teleport 到 body，并把锚点收进视口', async () => {
    mount(Tooltip, {
      props: { visible: true, x: 2, y: 20, width: 200 },
      slots: { default: '<div class="content">detail</div>' },
      attachTo: document.body,
    })
    await nextTick()

    const tip = document.querySelector<HTMLElement>('.ui-tooltip')
    expect(tip).not.toBeNull()
    expect(tip?.textContent).toContain('detail')
    // 锚点太靠左时不能把浮层推出视口
    expect(parseFloat(tip!.style.left)).toBeGreaterThanOrEqual(12)
  })
})
