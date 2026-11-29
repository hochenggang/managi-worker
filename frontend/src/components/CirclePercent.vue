<template>
  <div class="circle-progress" aria-hidden="true">
    <svg :width="size" :height="size" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
      <circle class="background-circle" cx="50" cy="50" :r="radius" fill="none" :stroke-width="strokeWidth" />
      <circle class="progress-circle" cx="50" cy="50" :r="radius" fill="none" :stroke-width="strokeWidth"
        :stroke-dasharray="dashArray" :stroke-dashoffset="dashOffset" />
    </svg>
  </div>
</template>

<script lang="ts">
import { defineComponent, computed } from "vue";

export default defineComponent({
  name: "CircleProgress",
  props: {
    /** 0-100：与 useSFTP 的 uploadProgress/downloadProgress 同一口径。 */
    percent: {
      type: Number,
      required: true,
      validator: (value: number) => value >= 0 && value <= 100,
    },
    size: {
      type: Number,
      default: 14,
    },
    strokeWidth: {
      type: Number,
      default: 10,
    },
  },
  setup(props) {
    const radius = computed(() => props.size * 2 + props.strokeWidth);
    const dashArray = computed(() => 2 * Math.PI * radius.value);
    const ratio = computed(() => Math.min(1, Math.max(0, props.percent / 100)));
    const dashOffset = computed(() => dashArray.value * (1 - ratio.value));

    return {
      radius,
      dashArray,
      dashOffset,
    };
  },
});
</script>

<style scoped>
.circle-progress {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.1px;
}

svg {
  transform: rotate(-90deg);
  transform-origin: center;
}

.background-circle {
  stroke: var(--color-border);
}

.progress-circle {
  stroke: var(--color-accent);
  transition: stroke-dashoffset 0.2s linear;
}
</style>
