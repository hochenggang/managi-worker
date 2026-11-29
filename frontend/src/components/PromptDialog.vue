<template>
  <Modal v-if="promptState.visible" @close="cancel">
    <form class="prompt-dialog" @submit.prevent="submit" @keydown.esc.prevent="cancel">
      <h3 class="prompt-title">{{ promptState.title }}</h3>
      <p v-if="promptState.message" class="prompt-message">{{ promptState.message }}</p>
      <input
        ref="inputEl"
        v-model="value"
        class="prompt-input"
        type="text"
        :aria-label="promptState.title"
        :placeholder="promptState.placeholder"
        :maxlength="promptState.maxLength"
        @input="clearError"
      />
      <p v-if="promptState.error" class="prompt-error" role="alert">{{ promptState.error }}</p>
      <div class="prompt-actions">
        <button type="button" class="small-button" @click="cancel">
          {{ promptState.cancelText || t('common.cancel') }}
        </button>
        <button type="submit" class="small-button prompt-primary" :disabled="!value.trim()">
          {{ promptState.confirmText || t('common.confirm') }}
        </button>
      </div>
    </form>
  </Modal>
</template>

<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Modal from '@/components/Modal.vue'
import { usePrompt } from '@/composables/usePrompt'

const { t } = useI18n()
const { promptState, accept, cancel, clearError } = usePrompt()
const inputEl = ref<HTMLInputElement | null>(null)
const value = ref('')

watch(
  () => promptState.value.visible,
  async (visible) => {
    if (!visible) return
    value.value = promptState.value.initialValue
    await nextTick()
    inputEl.value?.focus()
    inputEl.value?.select()
  },
)

function submit(): void {
  accept(value.value)
}
</script>

<style scoped>
.prompt-dialog {
  width: min(24rem, calc(100vw - 2rem));
  padding: 1.25rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.prompt-title {
  margin: 0;
  font-size: 1rem;
  color: var(--color-font-1);
}

.prompt-message {
  margin: 0;
  color: var(--color-font-3);
  font-size: 0.85rem;
  line-height: 1.5;
  white-space: pre-line;
}

.prompt-input {
  padding: 0.4rem 0.5rem;
  background-color: var(--color-input-bg);
  border: 1px solid var(--color-border);
  border-radius: 0;
  color: var(--color-font-1);
  font-size: 0.9rem;
}

.prompt-input:focus {
  border-color: var(--color-accent);
  outline: none;
}

.prompt-error {
  margin: 0;
  color: var(--color-red);
  font-size: 0.8rem;
  line-height: 1.5;
}

.prompt-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
}

.prompt-primary {
  background-color: var(--color-accent);
  border-color: var(--color-accent);
  color: var(--color-bg);
}
</style>
