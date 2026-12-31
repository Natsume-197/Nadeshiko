<script setup lang="ts">
import { mdiChevronRight, mdiPlus } from '@mdi/js';
import type { AnkiDeckNote } from '~/composables/useAnkiDeckNews';
import type { SourceOptions, StudySettings, StudySource, StudySummary } from '~/utils/study';
import { canStudy, COUNTS, type Deck, earlyFor } from '~/utils/studyDecks';

/** A deck of the start page: what it has for today, which a press begins, and the sources of its words, which open under
 * it. */
const props = defineProps<{
  deck: Deck;
  summary: StudySummary;
  settings: StudySettings;
  /** What there is to say of it only, if it is or was one of their Anki. */
  notes: readonly AnkiDeckNote[];
  open: boolean;
  /** Where it stands among the decks. */
  place: { at: number; of: number };
  busy: boolean;
  /** How many cards it has for today is on its way. */
  coming: boolean;
}>();
const emit = defineEmits<{
  /** They are about to study it. */
  near: [];
  /** So many more of its new words, today. */
  more: [count: number];
  toggle: [];
  settings: [];
  add: [];
  rename: [];
  move: [to: number];
  remove: [];
  order: [ids: number[]];
  source: [source: StudySource];
  active: [source: StudySource, active: boolean];
  removeSource: [source: StudySource];
  episode: [source: StudySource, change: Partial<SourceOptions>];
  resumeAnki: [];
  turnOnFsrs: [];
  leaveKept: [];
}>();

/** How many more a press asks for. */
const MORE = 10;

const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
const say = useActionToast();
const panel = useId();
const near = useHoverIntent(() => emit('near'));

const can = computed(() => props.coming || canStudy(props.deck, props.summary, Date.now(), earlyFor(props.settings)));
/** There is nothing in it to be done with, nor to say that is done. */
const isBare = computed(() => props.deck.cards === 0 && props.deck.sources.length === 0 && !props.deck.view);
/** The new words of today are done, maybe in another deck, and this one has more. */
const hasMore = computed(() => props.deck.more && props.deck.today.fresh === 0);
function press() {
  if (isBare.value) return emit('toggle');
  if (!hasMore.value) return say(t('study.decks.done', { name: props.deck.name }));
  const { newDone } = props.summary.counts;
  const told = newDone > 0 ? t('study.decks.newDone', { count: formatNumber(newDone) }, newDone) : t('study.decks.done', { name: props.deck.name });
  say(told, t('study.end.more', { count: MORE }), () => emit('more', MORE));
}

const sources = computed(() => props.deck.sources);
/** One after another, so which one goes first is theirs to say. */
const isInOrder = computed(
  () => sources.value.length > 1 && (props.deck.settings.newOrder ?? props.settings.options.newOrder) === 'list',
);
function move(from: number, to: number) {
  const ids = sources.value.map(({ id }) => id);
  ids.splice(to, 0, ...ids.splice(from, 1));
  emit('order', ids);
}
const list = useTemplateRef<HTMLElement>('list');
useDragOrder(list, { isOn: () => isInOrder.value && !props.busy, move });
</script>

<template>
  <li class="deck" :data-drag="place.of > 1 ? '' : undefined" :data-testid="`study-deck-${deck.id}`">
    <div class="deck__row">
      <button type="button" class="nd-study-icon deck__open" :aria-label="t('study.decks.sourcesOf', { name: deck.name })" :aria-expanded="open" :aria-controls="open ? panel : undefined" data-testid="study-deck-open" @click="emit('toggle')">
        <UiBaseIcon :path="mdiChevronRight" w="w-5" h="h-5" :size="20" />
      </button>
      <!-- In Anki a deck is studied by its name. Here the whole row does it. -->
      <NuxtLink v-if="can" :to="localePath(`/study/review?deck=${deck.id}`)" class="deck__name" draggable="false" data-testid="study-deck-start" v-on="near"><span>{{ deck.name }}</span></NuxtLink>
      <button v-else type="button" class="deck__name" data-testid="study-deck-start" @click="press"><span>{{ deck.name }}</span></button>
      <p v-for="{ kind, name } in COUNTS" :key="kind" class="deck__count" :class="deck.today[kind] > 0 ? `is-${kind}` : 'is-zero'">
        <span v-if="coming" class="nd-study-bone deck__coming" />
        <template v-else><span class="sr-only">{{ t(name) }}: </span>{{ formatNumber(deck.today[kind]) }}</template>
      </p>
      <!-- While it is being kept only here, nothing else can be done with it. -->
      <StudyDecksDeckMenu :deck="deck" :more="hasMore && !coming ? MORE : null" :place="place" :busy="busy || Boolean(deck.view?.leaving)" class="deck__menu" @more="emit('more', MORE)" @settings="emit('settings')" @add="emit('add')" @rename="emit('rename')" @move="emit('move', $event)" @remove="emit('remove')" />
    </div>
    <StudyDecksAnkiNotes v-if="notes.length > 0" :notes="notes" :busy="busy" class="deck__notes" @resume="emit('resumeAnki')" @turn-on="emit('turnOnFsrs')" @leave="emit('leaveKept')" />
    <div v-if="open" :id="panel" class="deck__sources">
      <ul v-if="sources.length > 0" ref="list">
        <StudyDecksSource
          v-for="(source, i) in sources"
          :key="source.id"
          :source="source"
          :place="isInOrder ? { at: i, of: sources.length } : null"
          :busy="busy"
          :plus="summary.plus"
          @settings="emit('source', source)"
          @active="emit('active', source, $event)"
          @move="move(i, $event)"
          @remove="emit('removeSource', source)"
          @episode="emit('episode', source, $event)"
        />
      </ul>
      <button v-else type="button" class="deck__add" data-testid="study-deck-first-source" @click="emit('add')">
        <span class="deck__plus"><UiBaseIcon :path="mdiPlus" w="w-[22px]" h="h-[22px]" :size="22" /></span>
        <span><b>{{ t('study.source.add') }}</b><small>{{ t(deck.anki === null ? 'study.decks.orSave' : 'study.decks.fromAnki') }}</small></span>
      </button>
    </div>
  </li>
</template>

<style scoped>
.deck {
  position: relative;
  border-top: 1px solid var(--study-line);
  background: var(--study-panel);
}

.deck[data-dragged] {
  z-index: 2;
  box-shadow: 0 6px 20px rgb(0 0 0 / 0.35);
}

.deck[data-dragged],
.deck[data-dragged] :is(a, button) {
  cursor: grabbing;
}

.deck__row {
  position: relative;
  display: grid;
  min-height: 56px;
  grid-template-columns: var(--deck-columns);
  align-items: center;
  column-gap: 8px;
  padding: 10px 14px 10px 20px;
}

.deck__row:hover {
  background: var(--surface-lift);
}

.deck__open {
  z-index: 1;
  margin-inline-start: -6px;
}

.deck__open > * {
  transition: transform 150ms ease;
}

.deck__open[aria-expanded='true'] > * {
  transform: rotate(90deg);
}

.deck__name {
  min-width: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 22px;
  text-align: start;
}

.deck__name span {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow-wrap: anywhere;
}

/* A press anywhere in the row. */
.deck__name::after {
  position: absolute;
  inset: 0;
  content: '';
}

.deck__name:focus-visible {
  outline: none;
}

.deck__name:focus-visible::after {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: -2px;
}

.deck__count {
  font-size: 16px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.deck__coming {
  width: 20px;
  margin-inline: auto;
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

.is-zero {
  font-weight: 400;
  color: var(--ink-faint);
}

.deck__menu {
  z-index: 1;
  justify-self: end;
}

.deck__notes {
  padding: 0 20px 14px 52px;
}

.deck__sources {
  padding-block: 8px;
  border-top: 1px solid var(--study-line);
}

.deck__sources [data-dragging] > :not([data-dragged]) {
  transition: transform 150ms ease;
}

.deck__add {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 16px;
  padding: 12px 14px 12px 52px;
  text-align: start;
}

.deck__add:hover {
  background: var(--surface-lift);
}

.deck__plus {
  display: grid;
  width: 52px;
  height: 52px;
  flex-shrink: 0;
  place-items: center;
  border-radius: 4px;
  background: var(--study-track);
  color: var(--ink-muted);
}

.deck__add b {
  display: block;
  font-size: 15px;
  font-weight: 600;
  line-height: 22px;
}

.deck__add small {
  font-size: 13px;
  line-height: 20px;
  color: var(--ink-muted);
}

@media (max-width: 640px) {
  .deck:first-child {
    border-top: 0;
  }

  .deck__row {
    min-height: 64px;
    column-gap: 1px;
    padding: 8px 6px 8px 14px;
    -webkit-touch-callout: none;
    user-select: none;
  }

  .deck__open {
    width: 28px;
    margin: 0;
  }

  .deck__name {
    margin-inline: 4px;
  }

  .deck__count {
    font-size: 15.5px;
  }

  .deck__notes {
    padding: 0 16px 14px 20px;
  }

  .deck__sources {
    padding-block: 0 12px;
    border-top: 0;
  }

  .deck__add {
    gap: 12px;
    padding: 10px 16px 10px 20px;
  }
}
</style>
