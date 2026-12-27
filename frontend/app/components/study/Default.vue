<script setup lang="ts">
import { mdiRestore } from '@mdi/js';

/** Under what a deck does its own way: what the settings say, which it goes back to with this. */
defineProps<{ value: string }>();
const emit = defineEmits<{ back: [] }>();

const { t } = useI18n();
</script>

<template>
  <button type="button" class="default" data-testid="study-default" @click="emit('back')">
    <UiBaseIcon :path="mdiRestore" w="w-[15px]" h="h-[15px]" :size="15" />{{ t('study.settings.default', { value }) }}
  </button>
</template>

<style scoped>
.default {
  display: flex;
  min-height: 24px;
  align-items: center;
  gap: 5px;
  font-size: 13px;
  font-weight: 400;
  line-height: 20px;
  text-align: start;
  color: var(--ink-muted);
}

.default:hover {
  color: var(--ink);
}
</style>
