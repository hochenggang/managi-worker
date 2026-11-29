import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import CirclePercent from '@/components/CirclePercent.vue'

// 进度环历史上把 0-100 当成 0-1，导致任何非零进度都画成满环；
// 这里锁死 0-100 契约，避免“进度根本不动”的回归。
describe('CirclePercent', () => {
  function offsets(percent: number): number[] {
    const wrapper = mount(CirclePercent, { props: { percent } })
    const circles = wrapper.findAll('.progress-circle')
    return circles.map((circle) => Number(circle.attributes('stroke-dashoffset')))
  }

  it('0 / 50 / 100 分别对应空环、半环、满环', () => {
    const [zero] = offsets(0)
    const [half] = offsets(50)
    const [full] = offsets(100)
    expect(zero).toBeGreaterThan(0)
    expect(half).toBeCloseTo(zero / 2, 5)
    expect(full).toBeCloseTo(0, 5)
  })
})
