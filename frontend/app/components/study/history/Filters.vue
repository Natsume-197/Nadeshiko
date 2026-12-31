<script setup lang="ts">
import { mdiCalendarBlankOutline, mdiClose } from '@mdi/js';
import { studyDayIso } from '@brigadasos/nadeshiko-shared/studyDay';
import type { StudyDeck } from '~/utils/study';
import { type AnswerListing, dayOfIso } from '~/utils/studyHistory';

/** What to look for in the history. */
const props = defineProps<{ listing: AnswerListing; decks: ReadonlyArray<Pick<StudyDeck, 'id' | 'name'>>; today: number | null }>();
const emit = defineEmits<{ change: [change: Partial<AnswerListing>] }>();

const { t } = useI18n();
const { when } = useDayTexts(() => props.today ?? 0);

const text = ref(props.listing.q);
let typing: ReturnType<typeof setTimeout> | undefined;
onBeforeUnmount(() => clearTimeout(typing));
watch(text, (value) => {
  clearTimeout(typing);
  typing = undefined;
  if (value.trim() === props.listing.q) return;
  typing = setTimeout(() => {
    typing = undefined;
    emit('change', { q: value.trim() });
  }, 250);
});
watch(
  () => props.listing.q,
  (q) => {
    // While the address changes, the reader may have typed on.
    if (!typing && q !== text.value.trim()) text.value = q;
  },
);

const which = computed({
  get: () => (props.listing.failed ? 'failed' : 'all'),
  set: (value) => emit('change', { failed: value === 'failed' }),
});
const answers = computed(() => (['all', 'failed'] as const).map((value) => ({ value, label: t(`study.answers.${value}`) })));

const deck = computed({ get: () => props.listing.deck, set: (value) => emit('change', { deck: value }) });
const places = computed(() => [
  { value: null, label: t('study.cards.deck.any') },
  ...props.decks.map(({ id, name }) => ({ value: id, label: name })),
]);

const day = computed(() => (props.listing.day === null || props.today === null ? null : when(props.listing.day)));
const change = (event: Event) => emit('change', { day: dayOfIso((event.target as HTMLInputElement).value) });
/** Anywhere on it opens the calendar of the browser, and not only its icon. Some have none to open. */
function showDays(event: MouseEvent) {
  try {
    (event.currentTarget as HTMLInputElement).showPicker?.();
  } catch {}
}
</script>

<template>
  <StudySearchBox v-model="text" :label="t('study.answers.search')" :placeholder="t('study.cards.searchHint')" test-id="study-history-search">
    <template #picks>
      <StudySegments v-model="which" class="history-search__which" :options="answers" :label="t('study.answers.which')" test-id="study-history-which" />
      <div v-if="decks.length > 1" class="history-search__deck">
        <StudySelect v-model="deck" :name="t('study.decks.deck')" :options="places" test-id="study-history-deck" />
      </div>
    </template>
    <template #menus>
      <label class="nd-study-select history-search__day" :class="{ 'is-chosen': day }">
        <UiBaseIcon :path="mdiCalendarBlankOutline" w="w-4" h="h-4" :size="17" />
        <span :class="{ 'history-search__any': !day }">{{ day ?? t('study.answers.day') }}</span>
        <input
          type="date"
          :aria-label="t('study.answers.day')"
          :value="listing.day === null ? '' : studyDayIso(listing.day)"
          :max="today === null ? undefined : studyDayIso(today)"
          data-testid="study-history-day"
          @click="showDays"
          @change="change"
        />
      </label>
      <button v-if="listing.day !== null" type="button" class="nd-study-icon" :aria-label="t('study.answers.anyDay')" :title="t('study.answers.anyDay')" data-testid="study-history-today" @click="emit('change', { day: null })">
        <UiBaseIcon :path="mdiClose" w="w-4" h="h-4" :size="17" />
      </button>
    </template>
  </StudySearchBox>
</template>

<style scoped>
.history-search__deck {
  display: flex;
  max-width: 220px;
  min-width: 0;
}

.history-search__deck :deep(*) {
  min-width: 0;
}

.history-search__day {
  position: relative;
  flex-shrink: 0;
  border-color: transparent;
  background: none;
  padding-inline-end: 12px;
  white-space: nowrap;
  cursor: pointer;
}

.history-search__day:focus-within {
  outline: 2px solid var(--input-focus-ring);
}

/* It is there to be pressed. What it says is under it, in the words of the site. */
.history-search__day input {
  position: absolute;
  inset: 0;
  width: 100%;
  opacity: 0;
  cursor: pointer;
}

@media (max-width: 640px) {
  /* What does not fit beside them goes to another line. */
  .study-search :deep(.study-search__picks) {
    min-width: min-content;
  }

  .history-search__which {
    flex: 1 0 auto;
  }

  .history-search__which :deep(label) {
    height: 34px;
    padding-inline: 10px;
  }

  .history-search__deck {
    max-width: none;
    min-width: 84px;
    flex: 1 1 84px;
    /* The name of a deck is cut, and does not ask for room. */
    contain: inline-size;
  }

  .history-search__any {
    display: none;
  }

  .history-search__day.nd-study-select {
    height: 42px;
    padding-inline: 12px;
    border-radius: 12px;
    background: var(--study-panel);
    color: var(--ink);
  }
}
</style>
