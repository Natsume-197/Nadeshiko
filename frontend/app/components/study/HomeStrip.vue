<script setup lang="ts">
/** On the home page, one line with what waits today for a reader who studies. Nothing when nothing does. */
const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
const { waiting, prepare } = useStudyWaiting();
onServerPrefetch(prepare);

const has = computed(() => (waiting.value ? waiting.value.due + waiting.value.fresh > 0 : false));
/** So much piled up that a total would only scare. */
const isBehind = computed(() => waiting.value?.minutes === null);
/** The start page is where a reader with a pile chooses how to go about it. */
const to = computed(() => localePath(isBehind.value ? '/srs' : '/srs/learn'));
const title = computed(() =>
  isBehind.value
    ? t('study.strip.behind')
    : t('study.strip.title', { time: t('study.minutes', { count: formatNumber(waiting.value?.minutes ?? 0) }) }),
);
const ring = computed(() => {
  const { due = 0, fresh = 0, done = 0 } = waiting.value ?? {};
  const left = due + fresh;
  const label = t('study.today.progress', { done: formatNumber(done), all: formatNumber(done + left) });
  return { left, share: done / (done + left), label };
});
const kinds = computed(() => {
  const { due = 0, fresh = 0 } = waiting.value ?? {};
  return isBehind.value ? [] : ([['fresh', fresh], ['due', due]] as const).filter(([, count]) => count > 0);
});
</script>

<template>
  <section v-if="has" :aria-label="t('study.title')" data-testid="home-study">
    <NuxtLink :to="to" class="study-strip" data-testid="home-study-start">
      <StudyHomeRing v-if="!isBehind" v-bind="ring" small />
      <span class="study-strip__title">{{ title }}</span>
      <i18n-t v-for="[kind, count] in kinds" :key="kind" :keypath="`study.strip.${kind}`" :plural="count" tag="span" scope="global" class="study-strip__count">
        <template #count><b :class="`is-${kind}`">{{ formatNumber(count) }}</b></template>
      </i18n-t>
      <span class="study-strip__start">{{ t('study.today.start') }}</span>
    </NuxtLink>
  </section>
</template>

<style scoped>
.study-strip {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 44px;
  margin-top: 10px;
  padding: 6px 7px 6px 14px;
  border: 1px solid var(--line-subtle);
  border-radius: 10px;
  background: var(--card-background);
  color: var(--ink);
  font-size: 14px;
  transition: background-color 150ms;
}

.study-strip:hover {
  background: var(--surface-hover);
}

.study-strip__title {
  font-weight: 600;
}

.study-strip__count {
  color: var(--ink-muted);
}

.study-strip__count b {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.is-fresh {
  color: var(--study-new);
}

.is-due {
  color: var(--study-due);
}

.study-strip__start {
  flex-shrink: 0;
  margin-inline-start: auto;
  padding: 4px 12px;
  border-radius: 7px;
  background: rgb(var(--c-brand) / 0.16);
  color: color-mix(in srgb, rgb(var(--c-brand)) 78%, var(--ink));
  font-weight: 600;
  transition: background-color 150ms;
}

.study-strip:hover .study-strip__start {
  background: rgb(var(--c-brand) / 0.26);
}

/* The minutes say enough where there is no room for the rest. */
@media (max-width: 480px) {
  .study-strip {
    gap: 8px;
    padding-inline-start: 12px;
    font-size: 13px;
  }

  .study-strip__count {
    display: none;
  }
}
</style>
