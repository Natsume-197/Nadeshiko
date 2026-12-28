<script setup lang="ts">
import { lengthText, STATS_RANGES, type StatsRange, studyStatsApi } from '~/utils/studyStats';
import { readId } from '~/utils/studyCards';

definePageMeta({
  robots: false,
  middleware: ['study-reader', 'locale-preference'],
});

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const account = userStore();
const study = useStudy();

useSeoMeta({ title: () => `${t('study.nav.stats')} · ${t('study.title')}` });

/** What to look at, in the address: how far back, and which deck. What is usual is not there. */
function look(change: { days?: StatsRange; deck?: number | null }) {
  const { days = range.value, deck: only = deck.value } = change;
  const query = { ...(days === STATS_RANGES[0] ? {} : { days }), ...(only === null ? {} : { deck: only }) };
  void router.replace({ query });
}
const range = computed<StatsRange>({
  get: () => STATS_RANGES.find((days) => String(days) === route.query.days) ?? STATS_RANGES[0],
  set: (days) => look({ days }),
});
const deck = computed<number | null>({
  get: () => readId(route.query.deck),
  set: (id) => look({ deck: id }),
});

const { data: history, ...days } = useStatsRequest('study:history-failed', (signal) =>
  studyStatsApi.history(deck.value, signal),
);
const { data: cards, ...counted } = useStatsRequest('study:card-stats-failed', (signal) =>
  studyStatsApi.cards(deck.value, signal),
);
const { data: stats, ...answered } = useStatsRequest('study:stats-failed', (signal) =>
  studyStatsApi.stats(range.value, deck.value, signal),
);
/** Apart, because it takes longer with a long history. */
const { data: words, ...known } = useStatsRequest('study:words-known-failed', (signal) =>
  studyStatsApi.known(range.value, deck.value, signal),
);
const { failed: uncounted } = known;
const main = [days, counted, answered];
const failed = computed(() => main.some((part) => part.failed.value));
/** What is shown is of another range or deck, until the ones asked for come. */
const outdated = computed(() => main.some((part) => part.loading.value) || (words.value !== null && known.loading.value));

function load() {
  void answered.load();
  void known.load();
}
function loadAll() {
  void days.load();
  void counted.load();
  load();
}
onMounted(() => {
  loadAll();
  void study.load();
});
watch([range, deck], ([, only], [, before]) => (only === before ? load() : loadAll()));
watch(
  () => account.userId,
  (id) => {
    for (const part of [...main, known]) part.clear();
    if (id) loadAll();
    else void router.replace(localePath('/study'));
  },
);

const ranges = computed(() =>
  STATS_RANGES.map((value) => ({
    value,
    label:
      value === 'all'
        ? t('study.stats.range.all')
        : value === 364
          ? lengthText(1, 'year', locale.value)
          : lengthText(value / 30, 'month', locale.value),
  })),
);
const decks = computed(() => study.summary.value?.decks ?? []);
const places = computed(() => [
  { value: null, label: t('study.cards.deck.any') },
  ...decks.value.map(({ id, name }) => ({ value: id, label: name })),
]);
/** One that the reader has deleted, in an old address. */
watch(decks, (all) => {
  if (deck.value !== null && !all.some(({ id }) => id === deck.value)) deck.value = null;
});

/** Words saved for later are not something to count yet. */
const isEmpty = computed(() => {
  if (deck.value !== null || !history.value || !cards.value || history.value.since !== null) return false;
  const { new: _, ...started } = cards.value.counts;
  return Object.values(started).every((count) => count === 0);
});
</script>

<template>
  <StudyArea :page="t('study.nav.stats')">
    <StudyStatsRetry v-if="failed" @retry="loadAll" />
    <div v-else-if="!history || !cards || !stats" class="stats__wait"><span class="nd-spinner" role="status" :aria-label="t('study.loading')" /></div>

    <div v-else-if="isEmpty" class="stats__wait" data-testid="study-stats-empty">
      <h2>{{ t('study.stats.empty.title') }}</h2>
      <p>{{ t('study.stats.empty.about') }}</p>
      <NuxtLink :to="localePath('/study')" class="nd-btn">{{ t('study.today.start') }}</NuxtLink>
    </div>

    <template v-else>
      <div class="stats__top">
        <StudySegments v-model="range" :options="ranges" :label="t('study.stats.range.label')" test-id="study-stats-range" />
        <StudySelect v-if="decks.length > 1 || deck !== null" v-model="deck" :name="t('study.stats.deck')" :options="places" test-id="study-stats-deck" />
      </div>
      <div class="stats" :class="{ 'is-outdated': outdated }" :aria-busy="outdated">
        <StudyStatsToday :today="history.today" />
        <StudyStatsDue :cards="cards" :range="range" />
        <StudyStatsCalendar class="is-wide" :history="history" />
        <StudyStatsReviews :stats="stats" :since="history.since" />
        <StudyStatsCounts :counts="cards.counts" :deck="deck" />
        <StudyStatsLengths :title="t('study.stats.intervals')" :spread="cards.intervals" data-testid="study-stats-intervals" />
        <StudyStatsLengths :title="t('study.stats.stability')" :spread="cards.stability" data-testid="study-stats-stability" />
        <StudyStatsPercents hard :title="t('study.stats.difficulty')" :percents="cards.difficulty" data-testid="study-stats-difficulty" />
        <StudyStatsPercents :title="t('study.stats.recall')" :percents="cards.recall" data-testid="study-stats-recall" />
        <StudyStatsRetention :memory="history.memory" :goal="history.target" />
        <StudyStatsHours :hours="stats.hours" />
        <StudyStatsButtons :buttons="stats.buttons" />
        <StudyStatsAdded :cards="cards" :range="range" />
        <StudyStatsKnown class="is-wide" :words="words" :failed="uncounted" @retry="known.load" />
        <StudyStatsAnswers class="is-wide" :deck="deck" />
      </div>
    </template>
  </StudyArea>
</template>

<style scoped>
.stats__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 20px;
}

.stats {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
}

.stats > .is-wide {
  grid-column: 1 / -1;
}

.stats.is-outdated {
  opacity: 0.55;
  transition: opacity 0.15s ease 0.25s;
}

.stats__wait {
  display: flex;
  max-width: 44ch;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  margin-inline: auto;
  padding: 72px 0;
  text-align: center;
  color: var(--ink-muted);
}

.stats__wait h2 {
  font-size: 18px;
  font-weight: 700;
  color: var(--ink);
}

.stats__wait .nd-btn {
  height: 44px;
  padding-inline: 16px;
  color: var(--ink);
}

/* Half of less than this is not enough for the longest names. */
@media (max-width: 960px) {
  .stats {
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
}

/* The deck goes first there, as the name of what is below. */
@media (max-width: 640px) {
  .stats__top {
    flex-direction: column-reverse;
    align-items: stretch;
    margin-bottom: 16px;
  }

  .stats__top :deep(.nd-study-select) {
    height: 44px;
    font-size: 17px;
    font-weight: 600;
    color: var(--ink);
  }
}
</style>
