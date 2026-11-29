<template>
  <div class="loading-container" aria-hidden="true" :style="{
    'width': props.size + 'px',
    'height': props.size + 'px',
  }">
    <div class="loading-spinner" :style="{
      'border': props.thicknesses + 'px solid ' + (props.inheritColor ? 'currentColor' : 'var(--color-main)'),
      'border-top': props.thicknesses + 'px solid ' + (props.inheritColor ? 'transparent' : 'var(--color-sub)'),
    }"></div>
  </div>
</template>

<script setup lang="ts">
const props = defineProps({
  size: {
    type: Number,
    default: 15,
  },
  thicknesses: {
    type: Number,
    default: 3,
  },
  // 放进按钮里时跟随文字颜色，避免强调色底上的 spinner 和背景融成一片
  inheritColor: {
    type: Boolean,
    default: false,
  },
});
</script>

<style scoped>
.loading-container {
  position: relative;
}

.loading-spinner {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  0% {
    transform: rotate(0deg);
  }

  100% {
    transform: rotate(360deg);
  }
}
</style>
