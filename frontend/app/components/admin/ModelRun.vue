<script setup lang="ts">
import type { ModelRun, ModelTitle } from '~/utils/saidWords';

/** How far the queue has got, and the button that stops it. */
const props = defineProps<{ run: ModelRun; reading: ModelTitle | null; isStopping: boolean }>();
const emit = defineEmits<{ stop: [] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const { leftOf } = useModelCost();

const now = computed(() => (props.reading ? t('adminWords.readingNow', { title: props.reading.title }) : t('adminWords.starting')));
const about = computed(() => {
  const { titles, done, left } = props.run;
  return `${t('adminWords.readOf', { done: formatNumber(done), titles: formatNumber(titles) }, titles)} · ${leftOf(left)}`;
});
</script>

<template>
  <section data-testid="models-run">
    <div class="min-w-0 flex-1">
      <p class="truncate text-sm font-semibold text-ink" data-testid="models-run-now">{{ now }}</p>
      <progress class="nd-progress my-1.5 w-full" :value="run.sentences - run.left" :max="Math.max(run.sentences, 1)" :aria-label="now" />
      <p class="text-[13px] tabular-nums text-ink-muted" data-testid="models-run-left">{{ about }}</p>
    </div>
    <button type="button" class="nd-btn ms-3 shrink-0 !text-ink" :disabled="isStopping" data-testid="models-stop" @click="emit('stop')">{{ t('adminWords.stop') }}</button>
  </section>
</template>
