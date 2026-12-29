<script setup lang="ts">
import { mdiStarOutline, mdiTrayArrowDown } from '@mdi/js';
import { type AnswerPage, studyStatsApi } from '~/utils/studyStats';
import { glossLanguageFor } from '~/utils/wordCard';
import { answerText } from '~/utils/study';

/** The reader's latest answers, each leading to its card. */
const props = defineProps<{ deck: number | null }>();

const { t, locale } = useI18n();
const { formatDate } = useFormat();
const localePath = useLocalePath();

const { data, loading, failed, load, clear } = useStatsRequest('study:answers-failed', async (signal): Promise<AnswerPage> => {
  const shown = data.value?.answers ?? [];
  const next = await studyStatsApi.answers(shown.at(-1)?.id, glossLanguageFor(locale.value), props.deck, signal);
  return { answers: [...shown, ...next.answers], more: next.more };
});
onMounted(load);
watch(
  () => props.deck,
  () => {
    clear();
    void load();
  },
);

/** The time of what was today, and the day of what was not. */
const whenOf = computed(() => {
  const now = new Date();
  const time = { hour: 'numeric', minute: '2-digit' } as const;
  const today = new Intl.DateTimeFormat(locale.value, time);
  const thisYear = new Intl.DateTimeFormat(locale.value, { ...time, day: 'numeric', month: 'short' });
  return (at: number) => {
    const day = new Date(at);
    if (day.toDateString() === now.toDateString()) return today.format(at);
    return day.getFullYear() === now.getFullYear() ? thisYear.format(at) : formatDate(at);
  };
});

const list = ref<HTMLElement | null>(null);
/** The button goes away after the last ones, so the keyboard goes on from the first of the new ones. */
async function showMore() {
  const shown = data.value?.answers.length ?? 0;
  await load();
  if (failed.value) return;
  await nextTick();
  list.value?.children[shown]?.querySelector('a')?.focus({ preventScroll: true });
}
</script>

<template>
  <StudyStatsCard class="latest" :title="t('study.stats.latest.title')" :empty="data?.answers.length === 0" data-testid="study-stats-answers">
    <ul v-if="data" ref="list" class="answers">
      <li v-for="answer in data.answers" :key="answer.id">
        <NuxtLink :to="localePath({ path: '/study/cards', query: { card: answer.key } })">
          <span class="answers__word" lang="ja"><b>{{ answer.headword }}</b> <small v-if="answer.reading && answer.reading !== answer.headword">{{ answer.reading }}</small></span>
          <span class="answers__meaning">{{ answer.meaning }}</span>
          <span class="answers__what" :class="{ 'is-failed': answer.rating === 1 }">
            {{ t(answerText(answer.rating)) }}
            <UiBaseIcon v-if="answer.origin !== 'web'" :path="answer.origin === 'anki' ? mdiStarOutline : mdiTrayArrowDown" w="w-3.5" h="h-3.5" :size="14" class="answers__place" role="img" :aria-label="t(`study.cards.reviews.${answer.origin}`)" :title="t(`study.cards.reviews.${answer.origin}`)" />
          </span>
          <span class="answers__when">{{ whenOf(answer.at) }}</span>
        </NuxtLink>
      </li>
    </ul>
    <StudyStatsRetry v-if="failed" @retry="load" />
    <div v-else-if="!data" class="answers__wait" role="status" :aria-label="t('study.loading')">
      <span v-for="n in 6" :key="n" class="nd-study-bone" aria-hidden="true" />
    </div>
    <button v-else-if="data.more" type="button" class="answers__more" :disabled="loading" data-testid="study-stats-more" @click="showMore">
      {{ t('study.stats.latest.more') }}
    </button>
  </StudyStatsCard>
</template>

<style scoped>
.latest > :deep(.panel__body) {
  padding: 8px 0 0;
}

.answers a {
  display: grid;
  min-height: 48px;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) 120px 140px;
  align-items: center;
  gap: 0 20px;
  padding-inline: 20px;
  font-size: 14px;
}

.answers li {
  border-top: 1px solid var(--study-line);
}

.answers a:hover {
  background: var(--surface-lift);
}

.answers a:focus-visible {
  outline-offset: -2px;
}

.answers__word {
  display: flex;
  min-width: 0;
  align-items: baseline;
  white-space: nowrap;
}

.answers__word b {
  min-width: 0;
  overflow: hidden;
  font-size: 18px;
  font-weight: 600;
  text-overflow: ellipsis;
}

.answers__word small {
  min-width: 0;
  overflow: hidden;
  flex: 0 1000 auto;
  margin-inline-start: 10px;
  font-size: 13px;
  text-overflow: ellipsis;
  color: var(--ink-faint);
}

.answers__meaning {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.answers__what {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  text-align: end;
}

.answers__place {
  color: var(--ink-faint);
}

.answers__what.is-failed {
  color: var(--study-learn);
}

.answers__when {
  text-align: end;
  color: var(--ink-muted);
}

.answers__wait {
  display: grid;
  gap: 34px;
  padding: 17px 20px;
}

.answers__more {
  width: 100%;
  min-height: 48px;
  padding-inline: 20px;
  border-top: 1px solid var(--study-line);
  font-size: 14px;
  text-align: start;
  color: var(--ink-muted);
}

.answers__more:hover:not(:disabled) {
  background: var(--surface-lift);
  color: var(--ink);
}

.answers__more:focus-visible {
  outline-offset: -2px;
}

/* What it means goes under the word, and when it was under the answer. */
@media (max-width: 720px) {
  .answers a {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 2px 16px;
    padding-block: 9px 10px;
  }

  .answers__what {
    grid-area: 1 / 2;
  }

  .answers__meaning {
    grid-area: 2 / 1;
    color: var(--ink-muted);
  }

  .answers__when {
    font-size: 13px;
  }
}
</style>
