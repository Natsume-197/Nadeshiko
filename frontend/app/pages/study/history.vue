<script setup lang="ts">
import type { AnswerPage, GivenAnswer } from '@brigadasos/nadeshiko-shared/studyApi';
import type { CardDeck } from '~/composables/useCardDecks';
import { formatTook, type CardChange } from '~/utils/studyCards';
import {
  type AnswerListing,
  answerListingQuery,
  ANSWERS_PER_PAGE,
  askAnswers,
  EVERY_ANSWER,
  MOST_ANSWERS,
  readAnswerListing,
} from '~/utils/studyHistory';
import { glossLanguageFor } from '~/utils/wordCard';

/** Every answer of the reader, day by day. */
definePageMeta({
  robots: false,
  middleware: ['study-reader', 'locale-preference'],
});

const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const user = userStore();
const study = useStudy();

useSeoMeta({ title: () => `${t('study.answers.title')} · ${t('study.title')}` });

const listing = computed(() => readAnswerListing(route.query));
const listed = computed(() => JSON.stringify(listing.value));
const isNarrowed = computed(() => listed.value !== JSON.stringify(EVERY_ANSWER));
const mounted = ref(false);
/** The card open over the list, only in the browser: its window has nothing to show before. */
const openKey = computed(() => (mounted.value && typeof route.query.card === 'string' && route.query.card) || null);
const openCard = (card: string) => router.replace({ query: { ...route.query, card } });
const go = (change: Partial<AnswerListing>) =>
  router.replace({ query: answerListingQuery({ ...listing.value, ...change }) });

/** More of what there is, or the list from its beginning. */
let adding = false;
let limit = ANSWERS_PER_PAGE;
const { data, loading, failed, load, clear } = useStatsRequest('study:history-failed', async (signal): Promise<AnswerPage> => {
  const shown = adding ? data.value : null;
  const asked = { before: shown?.answers.at(-1)?.id, limit, locale: glossLanguageFor(locale.value) };
  const next = await askAnswers(listing.value, asked, signal);
  if (!shown) return next;
  const days = new Map([...shown.days, ...next.days].map((one) => [one.day, one]));
  return { ...next, answers: [...shown.answers, ...next.answers], days: [...days.values()] };
});
function begin(most = ANSWERS_PER_PAGE) {
  adding = false;
  limit = most;
  return load();
}
onMounted(() => {
  mounted.value = true;
  void begin();
  void study.load();
});
watch(listed, () => begin());
watch(
  () => user.userId,
  (id) => {
    clear();
    actions.forget();
    if (id) void begin();
    else void router.replace(localePath('/study'));
  },
);

const actions = useCardActions((from, to) => {
  if (openKey.value === from) return openCard(to);
});
const details = useCardDetails(actions.changes);
const openAnswer = computed(() => data.value?.answers.find(({ key }) => key === openKey.value));
/** What is done to a card changes how it is going. A list too long to ask for at once stays as it is. */
watch(actions.changes, () => {
  const count = data.value?.answers.length ?? 0;
  if (count <= MOST_ANSWERS) void begin(Math.max(ANSWERS_PER_PAGE, count));
});
const decks = computed((): CardDeck[] => study.summary.value?.decks.map(({ id, name, cards }) => ({ id, name, cards })) ?? []);
const act = (action: CardChange, key: string) => actions.act(action, [key]);
const toDeck = (id: number, key: string) =>
  actions.toDeck([key], id, decks.value.find((deck) => deck.id === id)?.name ?? '');
function close() {
  const { card: _, ...query } = route.query;
  // Opened from this list, going back leaves no extra step behind; opened by its address, there is nothing to go back to.
  if (window.history.state?.back === router.resolve({ query }).fullPath) router.back();
  else void router.replace({ query });
}

const { when } = useDayTexts(() => data.value?.today ?? 0);
const days = computed(() => {
  const totals = new Map(data.value?.days.map((one) => [one.day, one]));
  const byDay = new Map<number, GivenAnswer[]>();
  for (const answer of data.value?.answers ?? []) byDay.set(answer.day, [...(byDay.get(answer.day) ?? []), answer]);
  return [...byDay].map(([day, answers]) => {
    const total = totals.get(day);
    const about = total && [
      t('study.answers.answers', { count: formatNumber(total.answers) }, total.answers),
      ...(total.minutes > 0 ? [formatTook(total.minutes * 60_000, locale.value)] : []),
      ...(total.failed > 0 ? [t('study.answers.missed', { count: formatNumber(total.failed) }, total.failed)] : []),
    ];
    const name = when(day);
    return {
      ...{ day, answers, about: about?.join(' · ') },
      name: name.charAt(0).toLocaleUpperCase(locale.value) + name.slice(1),
    };
  });
});

const list = useTemplateRef<HTMLElement>('list');
/** The button goes away after the last ones, so the keyboard goes on from the first of the new ones. */
async function showMore() {
  const shown = data.value?.answers.length ?? 0;
  adding = true;
  limit = ANSWERS_PER_PAGE;
  await load();
  if (failed.value) return;
  await nextTick();
  list.value?.querySelectorAll<HTMLElement>('.given__link')[shown]?.focus({ preventScroll: true });
}
/** What is on screen is of another list, or there is nothing yet. */
const isLost = computed(() => failed.value && !adding);
</script>

<template>
  <StudyArea :page="t('study.nav.browse')">
    <StudyHistoryViews />
    <StudyHistoryFilters :listing="listing" :decks="decks" :today="data?.today ?? null" @change="go" />

    <section ref="list" class="history" :class="{ 'is-loading': loading && data }" :aria-busy="loading" :aria-label="t('study.answers.title')">
      <div v-if="isLost" class="nd-study-box history__none" role="alert">
        <p>{{ t('study.review.loadFailed') }}</p>
        <button type="button" class="nd-btn nd-study-btn" @click="load">{{ t('study.review.retry') }}</button>
      </div>
      <div v-else-if="!data" class="nd-study-box history__wait" role="status" :aria-label="t('study.loading')">
        <span v-for="n in 8" :key="n" class="nd-study-bone" aria-hidden="true" />
      </div>
      <div v-else-if="days.length === 0" class="nd-study-box history__none" data-testid="study-history-none">
        <h2>{{ t(isNarrowed ? 'study.answers.none.title' : 'study.answers.empty.title') }}</h2>
        <button v-if="isNarrowed" type="button" class="nd-btn nd-study-btn" @click="go(EVERY_ANSWER)">{{ t('study.answers.none.clear') }}</button>
        <template v-else>
          <p>{{ t('study.answers.empty.about') }}</p>
          <NuxtLink :to="localePath('/study')" class="nd-btn nd-study-btn">{{ t('study.today.start') }}</NuxtLink>
        </template>
      </div>
      <template v-else>
        <section v-for="one in days" :key="one.day" class="history__day" :aria-label="one.name" data-testid="study-history-of">
          <header>
            <h2>{{ one.name }}</h2>
            <p v-if="one.about">{{ one.about }}</p>
          </header>
          <ul class="nd-study-box">
            <StudyHistoryRow v-for="answer in one.answers" :key="answer.id" :answer="answer" @near="details.warm(answer.key)" />
          </ul>
        </section>
        <StudyStatsRetry v-if="failed" @retry="load" />
        <button v-else-if="data.more" type="button" class="nd-btn nd-study-btn history__more" :disabled="loading" data-testid="study-history-more" @click="showMore">
          {{ t('study.answers.more') }}
        </button>
      </template>
    </section>

    <StudyCardsDetail :card-key="openKey" :row="openAnswer" :details="details" :actions="actions" :decks="decks" @act="act" @deck="toDeck" @open="openCard" @close="close" />
  </StudyArea>
</template>

<style scoped>
.history {
  display: grid;
  gap: 28px;
  padding-top: 24px;
}

.history.is-loading {
  opacity: 0.55;
  transition: opacity 0.15s ease 0.25s;
}

.history__day {
  min-width: 0;
}

.history__day header {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 10px;
  padding-bottom: 10px;
}

.history__day h2 {
  font-size: 16px;
  font-weight: 600;
}

.history__day p {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
}

/* Its corners cut what it holds. */
.history__day ul {
  overflow: clip;
}

.history__wait {
  display: grid;
  gap: 40px;
  padding: 26px 20px;
}

.history__none {
  display: flex;
  min-height: 280px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 32px 20px;
  text-align: center;
  color: var(--ink-muted);
}

.history__none h2 {
  font-size: 17px;
  font-weight: 600;
  color: var(--ink);
}

.history__none .nd-btn,
.history__more {
  height: 40px;
  border-radius: 8px;
}

.history__more {
  justify-self: center;
}

@media (max-width: 640px) {
  .history {
    padding-top: 20px;
  }
}
</style>
