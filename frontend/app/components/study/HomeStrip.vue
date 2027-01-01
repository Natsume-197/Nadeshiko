<script setup lang="ts">
/** On the home page, what waits today for a reader who studies. Nothing when nothing does. */
const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
const { waiting, prepare } = useStudyWaiting();
onServerPrefetch(prepare);

const has = computed(() => (waiting.value ? waiting.value.due + waiting.value.fresh > 0 : false));
/** The start page is where a reader with a pile chooses how to go about it. */
const to = computed(() => localePath(waiting.value?.minutes === null ? '/study' : '/study/review'));
const counts = computed(() => {
  const { due = 0, fresh = 0, minutes } = waiting.value ?? {};
  if (minutes === null) return t('study.strip.behind');
  return [
    fresh > 0 && t('study.strip.fresh', { count: formatNumber(fresh) }, fresh),
    due > 0 && t('study.strip.due', { count: formatNumber(due) }, due),
  ]
    .filter(Boolean)
    .join(' · ');
});
</script>

<template>
  <section v-if="has && waiting" class="study-strip" :aria-label="t('study.title')" data-testid="home-study">
    <img v-if="waiting.picture" :src="waiting.picture" alt="" width="112" height="63" class="study-strip__picture" />
    <div class="study-strip__text">
      <p class="study-strip__title">
        {{ waiting.minutes === null ? t('study.title') : t('study.strip.title', { time: t('study.minutes', { count: formatNumber(waiting.minutes) }) }) }}
      </p>
      <p class="study-strip__counts">{{ counts }}</p>
    </div>
    <NuxtLink :to="to" class="nd-btn-accent study-strip__start" data-testid="home-study-start">{{ t('study.today.start') }}</NuxtLink>
  </section>
</template>

<style scoped>
.study-strip {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-block: 14px 18px;
  padding: 10px 16px 10px 10px;
  border: 1px solid var(--line-subtle);
  border-radius: 12px;
  background: var(--card-background);
  color: var(--ink);
}

.study-strip__picture {
  width: 112px;
  aspect-ratio: 16 / 9;
  border-radius: 8px;
  object-fit: cover;
}

.study-strip__text {
  min-width: 0;
  flex: 1;
}

.study-strip__title {
  font-size: 16px;
  font-weight: 700;
}

.study-strip__counts {
  font-size: 14px;
  color: var(--ink-muted);
}

.study-strip__start {
  height: 44px;
  flex-shrink: 0;
  padding-inline: 20px;
}

@media (max-width: 480px) {
  .study-strip {
    gap: 12px;
    padding-inline-start: 16px;
  }

  .study-strip__picture {
    display: none;
  }

  .study-strip__start {
    padding-inline: 14px;
  }
}
</style>
