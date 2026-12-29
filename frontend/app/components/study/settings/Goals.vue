<script setup lang="ts">
import type { StudyPace } from '@brigadasos/nadeshiko-shared/studyPace';
import type { StudySettings } from '~/utils/study';
import { askDay, decksAhead } from '~/utils/studyAhead/day';
import type { Deck } from '~/utils/studyDecks';
import { formatSpan } from '~/utils/studyRounds';

/** What a day comes to with each of some goals, to see what changes before choosing one. Choosing it only moves the
 * control: it is kept when they save it. */
const props = defineProps<{ settings: StudySettings; decks: readonly Deck[]; pace: StudyPace }>();
/** The percent the control is at. */
const goal = defineModel<number>({ required: true });
const emit = defineEmits<{ save: [] }>();

/** In percent. The one they have goes with them. */
const USUAL = [75, 80, 85, 88, 90, 92, 95];
const HEADS = ['reviews', 'time', 'recall'] as const;

const { t, locale } = useI18n();
const { formatNumber, formatPercent } = useFormat();
const id = useId();

const now = computed(() => Math.round(props.settings.retention * 100));
const goals = computed(() => [...new Set([...USUAL, now.value])].sort((a, b) => a - b));
const asked = computed(
  () =>
    new Map(
      goals.value.map((one) => {
        const decks = decksAhead({ ...props.settings, retention: one / 100 }, props.decks);
        return [one, askDay(decks, props.pace)];
      }),
    ),
);
const days = useDaysAhead(() => asked.value);

/** "1 h 20 min", with each number next to its unit where there is little room. */
const timeText = (minutes: number) => formatSpan(minutes, locale.value).replace(/(\d) /g, '$1\u00a0');
const rows = computed(() =>
  goals.value.map((one) => {
    const known = days.get(one);
    const { reviews = 0, minutes = 0, recall = 0 } = known?.day ?? {};
    return {
      goal: one,
      cells: known && [formatNumber(reviews), timeText(minutes), formatPercent(Math.round(recall * 100) / 100)],
      isOld: known?.asked !== asked.value.get(one),
    };
  }),
);
/** What explains the numbers: from which goal on a day has no room for all the reviews, or why they would remember more
 * than they ask for. The highest goals do not always give more, as no word comes back before a day. */
const why = computed(() => {
  const full = goals.value.find((one) => days.get(one)?.day.isFull);
  if (full !== undefined) return t('study.settings.compare.full', { goal: formatPercent(full / 100) });
  const isMore = goals.value.every((one) => Math.round((days.get(one)?.day.recall ?? 1) * 100) > one);
  return isMore ? t('study.settings.compare.more') : '';
});
const fresh = computed(() =>
  decksAhead(props.settings, props.decks).reduce((sum, { newPerDay }) => sum + newPerDay, 0),
);
</script>

<template>
  <div class="goals" data-testid="study-goals">
    <div role="radiogroup" :aria-label="t('study.settings.retention')" :aria-busy="rows.some(({ isOld }) => isOld)">
      <table class="goals__table">
        <thead>
          <tr>
            <th scope="col">{{ t('study.settings.compare.goal') }}</th>
            <th v-for="head in HEADS" :key="head" scope="col">{{ t(`study.settings.compare.${head}`) }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.goal" :class="{ 'is-on': row.goal === goal, 'is-old': row.isOld }" :data-testid="`study-goal-${row.goal}`" @click="goal = row.goal">
            <th scope="row">
              <label>
                <input v-model="goal" type="radio" class="sr-only" :name="id" :value="row.goal" :aria-describedby="HEADS.map((head) => `${id}-${row.goal}-${head}`).join(' ')" />
                <i />
                <span>
                  <b>{{ formatPercent(row.goal / 100) }}</b>
                  <small v-if="row.goal === now">{{ t('study.settings.compare.now') }}</small>
                </span>
              </label>
            </th>
            <td v-for="(head, i) in HEADS" :id="`${id}-${row.goal}-${head}`" :key="head">
              <template v-if="row.cells">{{ row.cells[i] }}</template>
              <span v-else class="nd-study-bone" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <footer class="goals__foot">
      <div data-testid="study-goals-about">
        <p>{{ t('study.settings.compare.about', { count: formatNumber(fresh) }, fresh) }}</p>
        <p v-if="why">{{ why }}</p>
      </div>
      <button type="button" class="nd-btn-accent" :disabled="goal === now" data-testid="study-goals-save" @click="emit('save')">{{ t('study.edit.save') }}</button>
    </footer>
  </div>
</template>

<style scoped>
.goals {
  margin-top: 16px;
}

.goals__table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
  line-height: 20px;
  font-variant-numeric: tabular-nums;
}

.goals__table :is(th, td) {
  padding-inline: 6px 0;
  font-weight: 400;
  text-align: end;
}

.goals__table :is(th, td):first-child {
  padding-inline-start: 10px;
  text-align: start;
}

.goals__table :is(th, td):last-child {
  padding-inline-end: 10px;
}

.goals__table thead th {
  padding-bottom: 8px;
  font-size: 13px;
  line-height: 18px;
  text-wrap: balance;
  vertical-align: bottom;
  color: var(--ink-muted);
}

.goals__table tbody tr {
  height: 42px;
  border-top: 1px solid var(--study-line);
  cursor: pointer;
}

.goals__table tbody tr:hover {
  background: var(--surface-lift);
}

.goals__table tbody tr.is-on {
  background: var(--study-track);
}

.goals__table tbody tr:has(input:focus-visible) {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: -2px;
}

.goals__table label {
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
}

.goals__table label > span {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.goals__table b {
  font-weight: 600;
}

.goals__table small {
  font-size: 13px;
  color: var(--ink-muted);
}

.goals__table i {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  border: 1.5px solid var(--ink-faint);
  border-radius: 50%;
}

.goals__table .is-on i {
  border: 5.5px solid var(--ink);
}

/* Until it is worked out with what they have now. */
.goals__table .is-old td {
  color: var(--ink-faint);
}

.goals__table .nd-study-bone {
  width: 32px;
  margin-inline-start: auto;
}

.goals__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding-top: 14px;
  border-top: 1px solid var(--study-line);
}

.goals__foot p {
  font-size: 13px;
  line-height: 19px;
  text-wrap: pretty;
  color: var(--ink-muted);
}

.goals__foot button {
  flex-shrink: 0;
}

@media (max-width: 640px) {
  .goals__table :is(th, td):first-child {
    padding-inline-start: 8px;
  }

  .goals__table :is(th, td):last-child {
    padding-inline-end: 8px;
  }

  .goals__table thead th {
    font-size: 12px;
    line-height: 16px;
  }

  /* Hours with their minutes. */
  .goals__table th:nth-child(3) {
    width: 30%;
  }

  .goals__table tbody tr {
    height: 46px;
  }

  .goals__table label {
    gap: 8px;
  }

  .goals__table label > span {
    flex-direction: column;
    gap: 0;
  }

  .goals__table small {
    font-size: 12px;
    line-height: 14px;
  }

  .goals__foot {
    flex-direction: column;
    align-items: stretch;
    gap: 14px;
  }

  .goals__foot button {
    height: 44px;
    border-radius: 12px;
  }
}
</style>
