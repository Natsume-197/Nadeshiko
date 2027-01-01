<script setup lang="ts">
import { mdiHeadphones, mdiPauseCircleOutline, mdiPlus, mdiPlusCircleOutline, mdiSkipForwardOutline } from '@mdi/js';
import { MORE_WORDS } from '@brigadasos/nadeshiko-shared/studyApi';
import type { LastDone } from '~/composables/useSessionUndo';
import { type DeckNumbers, type StudySettings, type StudySummary, whenTheyComeBack } from '~/utils/study';
import { canStudyToday, cardsOf, COUNTS, type Deck } from '~/utils/studyDecks';
import { formatHour, formatSpan } from '~/utils/studyRounds';
import { type CatchUpChoice, formatStudyDay } from '~/utils/studyWorkload';

/** The day of a reader: the cards that are left in all their decks, down to 0, what they have done, and what comes after. */
const props = defineProps<{
  today: DeckNumbers;
  decks: readonly Deck[];
  summary: StudySummary;
  settings: StudySettings;
  /** So many cards a day, to choose from while a pile lasts. */
  paces: readonly CatchUpChoice[];
  /** What they did last in the session that has just ended. */
  last: LastDone | null;
  busy: boolean;
}>();
const emit = defineEmits<{
  /** They are about to begin. */
  near: [];
  more: [count: number];
  /** Without the extra words that are left. */
  fewer: [];
  pace: [perDay: number | null];
  undo: [];
}>();

/** What can be asked for when the time of the rounds is over, in minutes. */
const MORE_MINUTES = [30, 60, 120];

const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const router = useRouter();
const localePath = useLocalePath();
const review = computed(() => localePath('/srs/learn'));
const near = useHoverIntent(() => emit('near'));

/** The decks of their Anki that they study here too, and the ones that give cards. */
const anki = computed(() => props.decks.flatMap(({ view }) => view ?? []));
const theirs = computed(() => anki.value.filter(({ status }) => status === 'ready'));
const isOpen = computed(() => canStudyToday(props.summary, props.settings, anki.value, Date.now()));
const cards = computed(() => cardsOf(props.today));
/** They have never answered a card: what waits are their first words. */
const isFirst = computed(() => props.summary.since === null && cards.value > 0 && cards.value === props.today.fresh);

const { now: ankiNow } = useAnkiDeckNews(() => (theirs.value.some(({ until }) => until) ? null : (anki.value[0] ?? null)));
/** There is nothing for who only studies those: their Anki has to come, or they are on pause. The decks say which. */
const isStuck = computed(() => {
  const isOnlyTheirs = props.decks.length > 0 && props.decks.every(({ view, sources }) => view && sources.length === 0);
  return isOnlyTheirs && !isOpen.value && ankiNow.value !== null;
});

const { state, view, busy: changing, load, start, extend, end } = useStudyRounds();
const choosing = ref(false);
/** Whether the day is in rounds is known. They can be from another day: the server says. */
const isKnown = ref(props.settings.options.rounds === null || state.value !== null);
watch(
  () => props.settings.options.rounds !== null,
  async (hasAny) => {
    if (hasAny) await load();
    isKnown.value = true;
  },
  { immediate: true },
);
// What they are choosing stays as it is.
useComingBack(() => props.settings.options.rounds && !choosing.value && load());
function choose() {
  choosing.value = true;
  void load();
}
async function begin(asked: Parameters<typeof start>[0]) {
  if (await start(asked)) choosing.value = false;
}
/** The round of now, begun or waiting for the next one. */
const round = computed(() => {
  if (!view.value || !isOpen.value) return null;
  const { status, cards: all, done, index, rounds, isExtra, ends } = view.value;
  if (status !== 'open' && status !== 'done') return null;
  const which = { of: rounds.length, hour: formatHour(ends, locale.value) };
  return {
    left: status === 'open' ? all - done : 0,
    share: all > 0 ? done / all : 1,
    line:
      status === 'done'
        ? t('study.rounds.opens', { ...which, number: index + 2 })
        : isExtra
          ? t('study.rounds.extraNow', which)
          : t('study.rounds.now', { ...which, number: index + 1 }),
  };
});

const left = computed(() => round.value?.left ?? cards.value);
const done = computed(() => props.summary.today.words);
const share = computed(() => round.value?.share ?? (done.value + left.value > 0 ? done.value / (done.value + left.value) : 1));
/** There is something to begin right now. */
const isDue = computed(() => isOpen.value && left.value > 0 && !isStuck.value);
const minutes = computed(() => {
  const all = Math.max(1, Math.round(props.today.minutes));
  return round.value && state.value ? Math.max(1, Math.round((left.value * state.value.pace) / 60)) : all;
});

/** What comes next: later today, or tomorrow. */
const next = computed(() => {
  const soon = whenTheyComeBack(t, { words: props.summary, anki: theirs.value }, Date.now(), locale.value);
  if (soon) return soon;
  const days = [props.summary, ...theirs.value].map(({ tomorrow }) => tomorrow);
  if (days.includes(null)) return '';
  const count = days.reduce((sum, day) => sum + (day?.due ?? 0) + (day?.fresh ?? 0), 0);
  return count > 0 ? t('study.today.tomorrow', { count: formatNumber(count) }, count) : '';
});
/** What stands beside the ring when the cards by kind do not: a name, and what there is to say of it. */
const says = computed((): { title: string; about: string[] } | null => {
  if (isStuck.value) return { title: t('study.today.waiting'), about: [] };
  if (round.value) return { title: round.value.line, about: isDue.value ? [t('study.minutes', { count: minutes.value })] : [] };
  if (isFirst.value) {
    const title = t('study.today.first', { count: formatNumber(cards.value) }, cards.value);
    return { title, about: [t('study.today.about', { time: t('study.minutes', { count: minutes.value }) })] };
  }
  if (isOpen.value) return null;
  // The ones being learned that are still to come back today.
  if (cards.value > 0) return { title: t('study.today.waiting'), about: [next.value] };
  const isNew = props.summary.since === null && props.summary.today.answers === 0;
  return { title: t(isNew ? 'study.today.none' : 'study.today.allDone'), about: isNew ? [] : [next.value] };
});

const unit = (value: number, name: 'second' | 'minute' | 'hour', unitDisplay: 'long' | 'narrow') =>
  new Intl.NumberFormat(locale.value, { style: 'unit', unit: name, unitDisplay, maximumFractionDigits: name === 'hour' ? 1 : 0 }).format(value);
const lasted = (seconds: number) => {
  if (seconds < 60) return unit(seconds, 'second', 'long');
  return seconds < 5400 ? unit(seconds / 60, 'minute', 'long') : unit(seconds / 3600, 'hour', 'long');
};
/** The line that Anki has under its decks. */
const studied = computed(() => {
  const { answers: count, seconds } = props.summary.today;
  const pace = unit(count > 0 ? seconds / count : 0, 'second', 'narrow');
  return t('study.today.studied', { count: formatNumber(count), time: lasted(seconds), pace }, count);
});

/** One thing at most: the one that changes the day the most. */
const note = computed(() => {
  const { summary, settings, paces } = props;
  const { catchUp, caughtUp } = settings.options;
  const { canWait } = summary.counts;
  if (isStuck.value || round.value || !isOpen.value) return '';
  if (view.value?.status === 'over') {
    return t('study.rounds.over', { done: formatNumber(view.value.allDone), cards: formatNumber(view.value.all) });
  }
  if (catchUp) {
    const doneBy = paces.find(({ perDay }) => perDay === catchUp.perDay)?.doneBy ?? null;
    return doneBy === null ? '' : t('study.catchUp.doneBy', { date: formatStudyDay(doneBy, locale.value) });
  }
  if (caughtUp === summary.day) return t('study.catchUp.done');
  if (paces.length > 0) return t('study.today.tooMany');
  return canWait > 0 ? t('study.catchUp.canWait', { count: formatNumber(canWait) }, canWait) : '';
});
/** No new words come for now, said whatever else there is to say. Not while another deck brings its new words. */
const newWait = computed(() => props.summary.newWait !== null && props.today.fresh === 0);

/** The ones they asked for today and have not begun. */
const extra = computed(() => (isDue.value && !round.value ? props.summary.extraLeft : 0));

interface Item {
  id: string;
  icon?: string;
  text: string;
  about?: string;
  run: () => unknown;
}
/** How many cards a day until they catch up. */
const paceItems = usePaceItems(
  () => props.paces,
  () => props.settings.options.catchUp?.perDay,
);
/** The rounds they have today. */
const roundItems = computed((): Item[] => {
  if (!view.value || view.value.status === 'finished') return [];
  const longer = view.value.status === 'over' ? MORE_MINUTES : [];
  return [
    ...longer.map((count) => ({
      id: `rounds-more-${count}`,
      text: `${t('study.rounds.more')}: ${formatSpan(count, locale.value)}`,
      run: () => extend(count),
    })),
    { id: 'rounds-change', text: t('study.rounds.change'), run: choose },
    { id: 'rounds-stop', text: t('study.rounds.stop'), run: end },
  ];
});
const changes = computed((): Item[] => {
  if (roundItems.value.length > 0) return roundItems.value;
  return isOpen.value ? paceItems.value.map((item) => ({ ...item, run: () => emit('pace', item.perDay) })) : [];
});

/** For who is done and wants to go on. */
const moreItems = computed((): Item[] => {
  const { summary } = props;
  if (isDue.value || isStuck.value || round.value) return [];
  return [
    ...(summary.more
      ? MORE_WORDS.map((count) => ({ id: `more-${count}`, icon: mdiPlus, text: t('study.end.more', { count }), run: () => emit('more', count) }))
      : []),
    ...(summary.ahead > 0
      ? [{ id: 'ahead', icon: mdiSkipForwardOutline, text: t('study.later.ahead', { count: summary.ahead }, summary.ahead), run: () => router.push(`${review.value}?ahead=${summary.day}`) }]
      : []),
    ...(summary.cards > summary.saved
      ? [{ id: 'listen', icon: mdiHeadphones, text: t(summary.today.words > 0 ? 'study.listen.open' : 'study.listen.openLast'), run: () => router.push(localePath('/srs/listen')) }]
      : []),
  ];
});

const figures = computed(() => [
  { id: 'new', count: props.today.fresh, name: t('study.today.new', props.today.fresh) },
  {
    id: 'reviews',
    count: props.today.learning + props.today.due,
    name: t('study.today.reviews', props.today.learning + props.today.due),
  },
  { id: 'minutes', count: minutes.value, name: t('study.today.min') },
]);

useReviewKeys(
  {
    active: () => isDue.value,
    revealed: () => false,
    buttons: () => 2,
    keys: () => props.settings.options.keys,
  },
  {
    reveal: () => void router.push(review.value),
    undo: () => props.last && emit('undo'),
  },
);
</script>

<template>
  <StudyHomeDaySkeleton v-if="!isKnown" />
  <!-- Over the day and not in it: it is about what does not come. -->
  <p v-if="isKnown && newWait" class="today__wait" data-testid="study-day-new-wait">
    <UiBaseIcon :path="mdiPauseCircleOutline" w="w-[18px]" h="h-[18px]" size="18" />
    <span>{{ t('study.today.newWait') }}</span>
  </p>
  <!-- Never with the one above, which is for a day without new words. -->
  <p v-if="isKnown && extra > 0" class="today__wait is-plain" data-testid="study-day-extra">
    <UiBaseIcon :path="mdiPlusCircleOutline" w="w-[18px]" h="h-[18px]" size="18" />
    <span>{{ t('study.today.extra', { count: formatNumber(extra) }, extra) }}</span>
    <button type="button" class="today__link" :disabled="busy" data-testid="study-fewer" @click="emit('fewer')">{{ t('study.today.fewer') }}</button>
  </p>
  <section v-if="isKnown" class="nd-study-box today" aria-labelledby="nd-study-today" data-testid="study-day">
    <header class="today__head">
      <h2 id="nd-study-today">{{ t('study.today.title') }}</h2>
      <p v-if="!says">{{ t('study.minutes', { count: minutes }) }}</p>
    </header>
    <div class="today__body">
      <StudyHomeRing v-if="!isStuck" :left="left" :share="share" :label="t('study.today.progress', { done: formatNumber(done), all: formatNumber(done + left) })" data-testid="study-day-left" />
      <div class="today__says">
        <div v-if="says" data-testid="study-day-says">
          <p class="today__title">{{ says.title }}</p>
          <p v-for="line in says.about.filter(Boolean)" :key="line">{{ line }}</p>
        </div>
        <template v-else>
          <ul class="today__figures" data-testid="study-day-figures">
            <li v-for="{ id, count, name } in figures" :key="id"><b :class="`is-${id}`">{{ formatNumber(count) }}</b>{{ name }}</li>
          </ul>
          <!-- On a phone these are what the colours of the decks mean. -->
          <ul class="today__kinds">
            <li v-for="{ kind, name } in COUNTS" :key="kind"><b :class="`is-${kind}`">{{ formatNumber(today[kind]) }}</b>{{ t(name) }}</li>
          </ul>
        </template>
        <p v-if="note || changes.length > 0" class="today__line" data-testid="study-day-note">
          <span v-if="note">{{ note }}</span>
          <StudyMoreMenu v-if="changes.length > 0" id="nd-study-day-change" :label="t('study.today.change')" button-class="today__link" width="min-w-64" test-id="study-day-change" :disabled="busy || changing">
            <template #button>{{ t(note && !settings.options.catchUp && !view ? 'study.today.spread' : 'study.today.change') }}</template>
            <StudyMenuItem v-for="item in changes" :key="item.id" :text="item.text" :about="item.about" :data-testid="`study-${item.id}`" @click="item.run()" />
          </StudyMoreMenu>
        </p>
        <p v-if="!isFirst || last" class="today__line today__studied">
          <span v-if="!isFirst" data-testid="study-day-studied">{{ studied }}</span>
          <button v-if="last" type="button" class="today__link" :disabled="busy" data-testid="study-undo" @click="emit('undo')">{{ t('study.review.undo') }}</button>
        </p>
      </div>
      <NuxtLink v-if="isDue" :to="review" class="nd-btn-accent today__go" data-testid="study-start" v-on="near">{{ t('study.today.start') }}</NuxtLink>
      <NuxtLink v-else-if="round" :to="review" class="nd-btn nd-study-btn today__go" data-testid="study-start" v-on="near">{{ t('study.rounds.goOn') }}</NuxtLink>
      <StudyMoreMenu v-else-if="moreItems.length > 0" id="nd-study-day-more" :label="t('study.today.more')" button-class="nd-btn nd-study-btn today__go" width="min-w-64" test-id="study-day-more" :disabled="busy">
        <template #button>{{ t('study.today.more') }}</template>
        <StudyMenuItem v-for="item in moreItems" :key="item.id" :text="item.text" :icon="item.icon" :data-testid="`study-${item.id}`" @click="item.run()" />
      </StudyMoreMenu>
    </div>
    <StudyRoundsDialog :open="choosing" :state="state" :settings="settings" :busy="changing" @close="choosing = false" @start="begin" />
  </section>
</template>

<style scoped>
/* On a computer what it holds says what it is. */
.today__head {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

.today__body {
  display: flex;
  align-items: center;
  gap: 32px;
  min-height: 132px;
  padding: 18px 24px;
}

.today__says {
  display: grid;
  min-width: 0;
  flex: 1;
  gap: 8px;
  font-size: 15px;
  line-height: 1.45;
  color: var(--ink-muted);
}

.today__title {
  margin-bottom: 2px;
  font-size: 18px;
  font-weight: 600;
  color: var(--ink);
}

.today__figures {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 32px;
}

.today__figures b {
  margin-inline-end: 7px;
  font-size: 18px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}

/* The colours of the kinds of cards, as on the home page of the site. */
.today__figures .is-new {
  color: var(--study-new);
}

.today__figures .is-reviews {
  color: var(--study-due);
}

.today__kinds {
  display: none;
}

.today__line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 12px;
  font-size: 14px;
}

.today__wait {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 14px;
  border: 1px solid color-mix(in srgb, #eab308 30%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, #eab308 12%, transparent);
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  color: var(--ink);
}

.today__wait :first-child {
  flex-shrink: 0;
  margin-top: 1px;
  color: var(--study-paused);
}

.today__wait.is-plain {
  border-color: var(--line);
  background: var(--study-panel);
}

.today__wait.is-plain :first-child {
  color: var(--ink-muted);
}

/* The height of its line, and more of it for a finger. */
.today__wait .today__link {
  position: relative;
  margin-inline-start: auto;
  flex-shrink: 0;
  font-weight: 600;
  text-decoration: underline;
  text-decoration-color: var(--line-hover);
  text-underline-offset: 3px;
}

.today__wait .today__link::after {
  position: absolute;
  inset: -8px -14px;
  content: '';
}

.today__wait .today__link:hover {
  text-decoration-color: currentColor;
}

.today__line :deep(.today__link) {
  display: inline-flex;
  min-height: 24px;
  align-items: center;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink);
  text-decoration: underline;
  text-decoration-color: var(--line-hover);
  text-underline-offset: 3px;
}

.today__line :deep(.today__link:hover) {
  text-decoration-color: currentColor;
}

.today__body :deep(.today__go),
.today__go {
  width: 200px;
  height: 44px;
  flex-shrink: 0;
  justify-content: center;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
}

@media (min-width: 641px) and (max-width: 760px) {
  .today__body :deep(.today__go),
  .today__go {
    width: 150px;
  }
}

@media (max-width: 640px) {
  .today__head {
    position: static;
    display: flex;
    width: auto;
    height: auto;
    min-height: 40px;
    align-items: center;
    justify-content: space-between;
    padding: 16px 20px 0;
    overflow: visible;
    clip-path: none;
  }

  .today__head h2 {
    font-size: 17px;
    font-weight: 600;
    line-height: 1.4;
  }

  .today__head p {
    font-size: 13px;
    color: var(--ink-muted);
  }

  .today__body {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 0 28px;
    min-height: 0;
    padding: 16px 20px 20px;
  }

  .today__says {
    display: contents;
  }

  .today__figures {
    display: none;
  }

  .today__kinds {
    display: grid;
    gap: 8px;
  }

  .today__kinds b {
    display: inline-block;
    min-width: 34px;
    margin-inline-end: 8px;
    font-size: 19px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .is-fresh {
    color: var(--study-new);
  }

  .is-learning {
    color: var(--study-learn);
  }

  .is-due {
    color: var(--study-due);
  }

  /* With no ring beside it. */
  .today__body:not(:has(.day-ring)) .today__says > :first-child {
    grid-column: 1 / -1;
  }

  /* Under the ring, and then the button with what they have done. */
  .today__line {
    grid-column: 1 / -1;
    justify-content: center;
    margin-top: 14px;
    font-size: 13px;
    text-align: center;
  }

  .today__body :deep(.today__go),
  .today__go {
    order: 1;
    width: 100%;
    height: 50px;
    margin-top: 20px;
    border-radius: 12px;
    font-size: 16px;
  }

  /* The menu has a wrapper of its own. */
  .today__body > :last-child {
    grid-column: 1 / -1;
  }

  .today__studied {
    order: 2;
  }
}

@media (max-width: 350px) {
  .today__body {
    column-gap: 18px;
  }

  .today__kinds {
    font-size: 14px;
  }

  .today__kinds b {
    min-width: 26px;
    margin-inline-end: 6px;
  }
}
</style>
