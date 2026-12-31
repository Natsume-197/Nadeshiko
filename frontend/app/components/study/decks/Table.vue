<script setup lang="ts">
import { mdiPlus } from '@mdi/js';
import type { SourceOptions, StudySettings, StudySource, StudySummary } from '~/utils/study';
import { COUNTS, type Deck } from '~/utils/studyDecks';

/** The decks of the reader, one under another as Anki has them, and a new one. */
const props = defineProps<{
  decks: readonly Deck[];
  summary: StudySummary;
  settings: StudySettings;
  isOpen: (id: number) => boolean;
  busy: boolean;
  /** How many cards they have for today is on its way. */
  coming: boolean;
}>();
const emit = defineEmits<{
  /** They are about to study it. */
  near: [deck: Deck];
  /** So many more of its new words, today. */
  more: [deck: Deck, count: number];
  create: [];
  toggle: [deck: Deck];
  settings: [deck: Deck];
  add: [deck: Deck];
  rename: [deck: Deck];
  orderDecks: [ids: number[]];
  remove: [deck: Deck];
  order: [deck: Deck, ids: number[]];
  source: [deck: Deck, source: StudySource];
  active: [source: StudySource, active: boolean];
  removeSource: [source: StudySource];
  episode: [deck: Deck, source: StudySource, change: Partial<SourceOptions>];
  resumeAnki: [decks: readonly Deck[]];
  turnOnFsrs: [deck: Deck];
  leaveKept: [deck: Deck];
}>();

const { t } = useI18n();

function move(from: number, to: number) {
  const ids = props.decks.map(({ id }) => id);
  ids.splice(to, 0, ...ids.splice(from, 1));
  emit('orderDecks', ids);
}
const list = useTemplateRef<HTMLElement>('list');
useDragOrder(list, { isOn: () => props.decks.length > 1 && !props.busy, move });

const { notesOf, keptNote } = useAnkiNotes();
/** The ones of their Anki, and what there is to say of them. */
const theirs = computed(() => props.decks.filter(({ view }) => view));
const notes = computed(() => shareNotes(theirs.value.map(({ view }) => (view ? notesOf(view) : []))));
const notesFor = (deck: Deck) => [
  ...(notes.value.own[theirs.value.indexOf(deck)] ?? []),
  ...(deck.kept ? [keptNote(deck.kept)] : []),
];
</script>

<template>
  <section class="nd-study-box decks" aria-labelledby="nd-study-decks" data-testid="study-decks">
    <header class="decks__head">
      <h2 id="nd-study-decks">{{ t('study.decks.title') }}</h2>
      <!-- Each number says it too. -->
      <p v-for="{ kind, name } in COUNTS" :key="kind" aria-hidden="true">{{ t(name) }}</p>
      <button type="button" class="nd-btn nd-study-btn decks__new" data-testid="study-new-deck" @click="emit('create')">
        <UiBaseIcon :path="mdiPlus" w="w-[18px]" h="h-[18px]" :size="18" />{{ t('study.decks.new') }}
      </button>
    </header>
    <StudyDecksAnkiNotes v-if="notes.shared.length > 0" :notes="notes.shared" :busy="busy" class="decks__notes" data-testid="study-decks-notes" @resume="emit('resumeAnki', theirs)" />
    <ul ref="list">
      <StudyDecksRow
        v-for="(deck, i) in decks"
        :key="deck.id"
        :deck="deck"
        :summary="summary"
        :settings="settings"
        :notes="notesFor(deck)"
        :open="isOpen(deck.id)"
        :place="{ at: i, of: decks.length }"
        :busy="busy"
        :coming="coming"
        @near="emit('near', deck)"
        @more="emit('more', deck, $event)"
        @toggle="emit('toggle', deck)"
        @settings="emit('settings', deck)"
        @add="emit('add', deck)"
        @rename="emit('rename', deck)"
        @move="move(i, $event)"
        @remove="emit('remove', deck)"
        @order="emit('order', deck, $event)"
        @source="emit('source', deck, $event)"
        @active="(source, active) => emit('active', source, active)"
        @remove-source="emit('removeSource', $event)"
        @episode="(source, change) => emit('episode', deck, source, change)"
        @resume-anki="emit('resumeAnki', [deck])"
        @turn-on-fsrs="emit('turnOnFsrs', deck)"
        @leave-kept="emit('leaveKept', deck)"
      />
    </ul>
  </section>
</template>

<style scoped>
.decks {
  --deck-columns: 24px minmax(0, 1fr) repeat(3, 96px) 122px;
  overflow: hidden;
}

.decks__head {
  display: grid;
  min-height: 60px;
  grid-template-columns: var(--deck-columns);
  align-items: center;
  column-gap: 8px;
  padding: 10px 14px 10px 20px;
}

.decks__head h2 {
  grid-column: 1 / 3;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.4;
}

.decks__head p {
  font-size: 13px;
  line-height: 20px;
  text-align: center;
  color: var(--ink-muted);
}

.decks__new {
  height: 36px;
  justify-self: end;
  gap: 6px;
  margin-inline-end: 6px;
  padding-inline: 10px 14px;
  border-radius: 8px;
}

.decks [data-dragging] > :not([data-dragged]) {
  transition: transform 150ms ease;
}

.decks__notes {
  padding: 14px 20px;
  border-top: 1px solid var(--study-line);
}

@media (min-width: 641px) and (max-width: 760px) {
  .decks {
    --deck-columns: 24px minmax(0, 1fr) repeat(3, 72px) 122px;
  }
}

/* The colours say which number is which: the day over them has their names. */
@media (max-width: 640px) {
  .decks {
    --deck-columns: 24px minmax(0, 1fr) repeat(3, 30px) 36px;
  }

  .decks__head {
    display: flex;
    justify-content: space-between;
    padding: 14px 12px 10px 20px;
  }

  .decks__head h2 {
    font-size: 17px;
  }

  .decks__head p {
    display: none;
  }

  .decks__notes {
    padding: 4px 20px 16px;
    border-top: 0;
    border-bottom: 1px solid var(--study-line);
  }

  .decks__new {
    height: 38px;
    margin: 0;
    border-radius: 10px;
  }
}
</style>
