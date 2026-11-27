<template>
  <teleport to="body">
    <Transition name="ctx-menu">
      <div
        v-if="visible"
        ref="menuEl"
        class="context-menu"
        :style="{ top: pos.y + 'px', left: pos.x + 'px' }"
        @click.stop
        @contextmenu.prevent
      >
        <div
          v-for="item in items"
          :key="item.label"
          class="context-menu-item"
          :class="{ danger: item.danger, disabled: item.disabled }"
          @click="handleClick(item)"
        >
          {{ item.label }}
        </div>
      </div>
    </Transition>
    <Transition name="ctx-overlay">
      <div v-if="visible" class="context-menu-overlay" @click="close" @contextmenu.prevent="close"></div>
    </Transition>
  </teleport>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

export interface MenuItem {
  label: string
  action?: () => void
  danger?: boolean
  disabled?: boolean
}

const props = defineProps<{
  visible: boolean
  x: number
  y: number
  items: MenuItem[]
}>()

const emit = defineEmits<{ (e: 'update:visible', value: boolean): void }>()

const menuEl = ref<HTMLElement | null>(null)
// 菜单是 fixed 定位：贴着屏幕右下角弹出时必须往里收，否则一半在视口外点不到。
const pos = ref({ x: props.x, y: props.y })

const EDGE = 4

function clampToViewport(): void {
  const el = menuEl.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  // 入场动画带 scale，getBoundingClientRect 量到的是缩小后的尺寸；用 offset 量真实占位。
  const width = el.offsetWidth || rect.width
  const height = el.offsetHeight || rect.height
  const maxX = Math.max(EDGE, window.innerWidth - width - EDGE)
  const maxY = Math.max(EDGE, window.innerHeight - height - EDGE)
  pos.value = {
    x: Math.max(EDGE, Math.min(props.x, maxX)),
    y: Math.max(EDGE, Math.min(props.y, maxY)),
  }
}

watch(
  () => [props.visible, props.x, props.y] as const,
  async ([visible]) => {
    if (!visible) return
    // 先按原始坐标渲染再量尺寸：高度取决于菜单项数量，不能拍脑袋估算。
    pos.value = { x: props.x, y: props.y }
    await nextTick()
    clampToViewport()
  },
  { flush: 'post' },
)

function close(): void {
  emit('update:visible', false)
}

function handleClick(item: MenuItem): void {
  if (item.disabled) return
  item.action?.()
  close()
}

// 滚动/缩放后 fixed 菜单会和目标脱节，按 Esc 也应该能收：统一在这里处理，所有调用方都受益。
// 菜单自身内容超高时会在内部滚动，那种 scroll 不能把菜单收掉。
function onViewportChange(event: Event): void {
  if (!props.visible) return
  if (event.type === 'scroll' && event.target instanceof Node && menuEl.value?.contains(event.target)) return
  close()
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') onViewportChange(event)
}

onMounted(() => {
  window.addEventListener('scroll', onViewportChange, true)
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('scroll', onViewportChange, true)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('keydown', onKeydown)
})
</script>

<style scoped>
.context-menu {
  position: fixed;
  min-width: 8rem;
  max-width: calc(100vw - 0.5rem);
  max-height: calc(100vh - 0.5rem);
  overflow-y: auto;
  padding: 0.35rem 0;
  background-color: var(--color-menu-bg);
  border: 1px solid var(--color-border);
  border-radius: 0;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  z-index: 2000;
}

.context-menu-item {
  padding: 0.45rem 0.75rem;
  font-size: 0.8rem;
  color: var(--color-font-1);
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.context-menu-item:hover:not(.disabled) {
  background-color: var(--color-hover-bg);
}

.context-menu-item.danger {
  color: var(--color-red);
}

.context-menu-item.disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.context-menu-overlay {
  position: fixed;
  inset: 0;
  z-index: 1999;
}

/* 菜单缩放淡入 */
.ctx-menu-enter-active {
  transition: transform 0.18s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.15s ease;
  transform-origin: top left;
}

.ctx-menu-leave-active {
  transition: transform 0.12s ease, opacity 0.1s ease;
  transform-origin: top left;
}

.ctx-menu-enter-from {
  transform: scale(0.88);
  opacity: 0;
}

.ctx-menu-leave-to {
  transform: scale(0.92);
  opacity: 0;
}

/* 遮罩淡入淡出 */
.ctx-overlay-enter-active,
.ctx-overlay-leave-active {
  transition: opacity 0.2s ease;
}

.ctx-overlay-enter-from,
.ctx-overlay-leave-to {
  opacity: 0;
}
</style>
