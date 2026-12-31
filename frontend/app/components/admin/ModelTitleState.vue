<script setup lang="ts">
import type { ModelTitle } from '~/utils/saidWords';

/** How far the model has got with a title. Nothing when it is all read. */
defineProps<{ title: ModelTitle; canRun: boolean }>();
const emit = defineEmits<{ run: [] }>();

const { t } = useI18n();
const { formatPercent } = useFormat();
</script>

<template>
  <span v-if="title.state === 'failed'" class="inline-flex items-center gap-3">
    <span class="text-sm text-red-400" data-testid="model-state">{{ t('adminWords.failed') }}</span>
    <button type="button" class="nd-btn !h-8 !text-sm" :disabled="!canRun" data-testid="model-run-again" @click.stop="emit('run')">{{ t('adminWords.retry') }}</button>
  </span>
  <span v-else-if="title.state === 'reading'" class="inline-flex items-center gap-2.5 text-sm tabular-nums text-ink" data-testid="model-state">
    <progress class="nd-progress w-20" :value="title.progress" max="1" :aria-label="t('adminWords.readingNow', { title: title.title })" />
    {{ formatPercent(title.progress) }}
  </span>
  <span v-else-if="title.state !== 'read'" class="text-sm text-ink-muted" data-testid="model-state">
    {{ t(title.state === 'waiting' ? 'adminWords.waiting' : 'adminWords.unread') }}
  </span>
</template>
