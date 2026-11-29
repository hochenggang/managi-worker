<template>
  <Teleport to="body">
    <Transition name="ui-tip">
      <div v-if="visible" ref="tipEl" class="ui-tooltip" :style="tipStyle" role="tooltip"
        @mouseenter="$emit('enter')" @mouseleave="$emit('leave')"
        @focusin="$emit('enter')" @focusout="$emit('leave')">
        <slot />
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'

// 极简 Tooltip：只负责定位、层级与进出场，内容完全交给调用方。
// 用 Teleport + fixed 而不是 absolute：文件管理容器有 overflow:hidden，
// 内联浮层会被裁掉，贴着工具栏的提示就永远显示不全。
const props = withDefaults(defineProps<{
  visible: boolean
  /** 锚点中心的视口横坐标。 */
  x: number
  /** 锚点底边的视口纵坐标。 */
  y: number
  width?: number
}>(), {
  width: 288,
})

defineEmits<{ enter: []; leave: [] }>()

const tipEl = ref<HTMLElement | null>(null)
const measuredHeight = ref(0)

const tipStyle = computed(() => {
  const margin = 12
  const vw = typeof window === 'undefined' ? 1280 : window.innerWidth
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight
  const width = Math.min(props.width, vw - margin * 2)
  const left = Math.max(margin, Math.min(props.x - width / 2, vw - width - margin))
  // 工具栏在顶部时向下展开；靠近视口底部时翻到锚点上方。
  const below = props.y + 8
  const above = props.y - measuredHeight.value - 8
  const top = below + measuredHeight.value > vh - margin && above > margin ? above : below
  return {
    left: `${left}px`,
    top: `${Math.max(margin, top)}px`,
    width: `${width}px`,
  }
})

watch(
  () => [props.visible, props.x, props.y] as const,
  async () => {
    if (!props.visible) {
      measuredHeight.value = 0
      return
    }
    await nextTick()
    measuredHeight.value = tipEl.value?.offsetHeight ?? 0
  },
  { immediate: true },
)
</script>

<style scoped>
.ui-tooltip {
  position: fixed;
  z-index: 9000;
  box-sizing: border-box;
  padding: 0.65rem 0.75rem;
  border: 1px solid var(--color-border);
  background-color: var(--color-surface);
  color: var(--color-font-1);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
  font-size: 0.75rem;
  line-height: 1.45;
  pointer-events: auto;
}

.ui-tooltip::before {
  content: '';
  position: absolute;
  top: -1px;
  left: 0;
  right: 0;
  height: 2px;
  background-color: var(--color-accent);
}

.ui-tip-enter-active,
.ui-tip-leave-active {
  transition: opacity 0.12s ease, transform 0.12s ease;
}

.ui-tip-enter-from,
.ui-tip-leave-to {
  opacity: 0;
  transform: translateY(-2px);
}
</style>
