<script setup lang="ts">
import { mdiStarOutline, mdiTrayArrowDown } from '@mdi/js';
import { type CardReview, formatInterval, formatTook } from '~/utils/studyCards';

/** Every answer that was given to a card, the latest first. Of one that is `inAnki`, where each was given says nothing. */
const props = defineProps<{ reviews: CardReview[]; inAnki?: boolean }>();
const FIRST = 8;
const RATINGS: Record<number, string> = {
  1: 'study.review.again',
  2: 'study.review.hard',
  3: 'study.review.good',
  4: 'study.review.easy',
};

const { t, locale } = useI18n();
const { formatDate, formatNumber } = useFormat();

const answers = computed(() => props.reviews.filter(({ rating }) => rating > 0));
const took = computed(() => answers.value.reduce((sum, { ms }) => sum + (ms ?? 0), 0));

const day = computed(() => {
  const year = new Date().getFullYear();
  const names = new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'short' });
  return (at: number) => (new Date(at).getFullYear() === year ? names.format(at) : formatDate(at));
});

const whole = ref(false);
const rows = computed(() => {
  const latest = [...props.reviews].reverse();
  return (whole.value ? latest : latest.slice(0, FIRST)).map((review) => {
    const { id, at, rating, interval, ms, origin } = review;
    const started = interval > 0 ? 'study.cards.reviews.brought' : 'study.cards.reviews.restarted';
    return {
      id,
      day: day.value(at),
      moment: formatDate(at, 'dateTime'),
      rating: t(RATINGS[rating] ?? started),
      isAgain: rating === 1,
      isAnswer: rating > 0,
      interval: interval === 0 ? '' : formatInterval(interval, locale.value),
      took: rating > 0 && ms ? formatTook(ms, locale.value) : '',
      place:
        origin === 'web' || props.inAnki
          ? null
          : origin === 'anki'
            ? { name: t('study.cards.reviews.anki'), icon: mdiStarOutline }
            : { name: t('study.cards.reviews.import'), icon: mdiTrayArrowDown },
    };
  });
});
</script>

<template>
  <section class="card-reviews nd-study-box">
    <header class="card-panel__head">
      <h3>{{ t('study.cards.reviews.title') }}</h3>
      <p data-testid="study-card-reviews"><b>{{ formatNumber(answers.length) }}</b><template v-if="took > 0"> · {{ formatTook(took, locale) }}</template></p>
    </header>
    <table class="card-reviews__table" data-testid="study-card-history">
      <thead>
        <tr>
          <th scope="col">{{ t('study.cards.reviews.date') }}</th>
          <th scope="col">{{ t('study.cards.reviews.rating') }}</th>
          <th scope="col">{{ t('study.cards.fact.interval') }}</th>
          <th scope="col">{{ t('study.cards.fact.time') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.id">
          <td :title="row.moment">{{ row.day }}</td>
          <td>
            <span class="card-reviews__rating" :class="{ 'is-again': row.isAgain, 'is-other': !row.isAnswer }">
              {{ row.rating }}
              <UiBaseIcon v-if="row.place" :path="row.place.icon" w="w-3.5" h="h-3.5" :size="14" class="card-reviews__place" role="img" :aria-label="row.place.name" :title="row.place.name" />
            </span>
          </td>
          <td>{{ row.interval }}</td>
          <td>{{ row.took }}</td>
        </tr>
      </tbody>
    </table>
    <button v-if="reviews.length > rows.length" type="button" class="card-reviews__all" data-testid="study-card-history-all" @click="whole = true">
      {{ t('study.cards.reviews.all', { count: formatNumber(reviews.length) }) }}
    </button>
  </section>
</template>

<style scoped>
.card-reviews__table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}

.card-reviews__table th {
  height: 30px;
  font-size: 13px;
  font-weight: 400;
  text-align: start;
  color: var(--ink-muted);
}

.card-reviews__table td {
  height: 36px;
  border-top: 1px solid var(--study-line);
}

.card-reviews__table :is(th, td) {
  padding-inline-end: 8px;
}

.card-reviews__table :is(th, td):first-child {
  padding-inline-start: 20px;
}

.card-reviews__table :is(th, td):nth-child(n + 3) {
  text-align: end;
}

.card-reviews__table :is(th, td):last-child {
  width: 84px;
  padding-inline-end: 20px;
}

.card-reviews__table td:last-child {
  color: var(--ink-muted);
}

.card-reviews__rating {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.card-reviews__rating.is-again {
  color: var(--study-learn);
}

.card-reviews__rating.is-other,
.card-reviews__place {
  color: var(--ink-faint);
}

.card-reviews__all {
  width: 100%;
  min-height: 44px;
  padding-inline: 20px;
  border-top: 1px solid var(--study-line);
  font-size: 14px;
  text-align: start;
  color: var(--ink-muted);
}

.card-reviews__all:hover {
  background: var(--surface-lift);
  color: var(--ink);
}

@media (max-width: 640px) {
  .card-reviews__table td {
    height: 42px;
  }

  .card-reviews__table :is(th, td):last-child {
    width: 76px;
  }
}
</style>
