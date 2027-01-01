<script setup lang="ts">
import { type KanjiSelection, MAX_SOURCES, type StudyDeck } from '@brigadasos/nadeshiko-shared/studyApi';
import { kanaCourse } from '@brigadasos/nadeshiko-shared/studyKana';
import type { DeckWay, ListGroup } from '~/composables/useNewDeck';
import { isMixed, type NewWordOrder } from '~/composables/useSourceChoices';
import { handleApiError } from '~/utils/apiError';
import { posthog } from '~/utils/posthogClient';
import { type SourceName, sourceKey } from '~/utils/study';
import { ANKI_FILE, handOverImport } from '~/utils/studyImport/handOver';
import { markLevel, type StartAnswer } from '~/utils/studyStart';
import type { KanjiGroupKind } from './Kanji.vue';

/** How a deck is made, or gets more to learn from: what it learns from, which of its words, and its name. One thing at a
 * time, each with a way back. */
type Step =
  | 'kana'
  | 'kanji'
  | 'kanji-more'
  | 'kanji-group'
  | 'kanji-custom'
  | 'ways'
  | 'shows'
  | 'lists'
  | 'group'
  | 'text'
  | 'anki'
  | 'sync'
  | 'file'
  | 'each'
  | 'one'
  | 'name';
const FIRST_STEPS = { kana: 'kana', kanji: 'kanji', show: 'shows', list: 'lists', text: 'text', anki: 'anki', empty: 'name' } as const;
const SIZES: Partial<Record<Step, 'wide' | 'form'>> = { ways: 'form', shows: 'wide', text: 'wide', one: 'form' };
/** The covers that fit beside how many there are. */
const COVERS = 5;

const { t } = useI18n();
const { formatNumber } = useFormat();
const router = useRouter();
const route = useRoute();
const localePath = useLocalePath();
const start = useNewDeck();
const study = useStudy();
const { settings, summary } = study;
const { overview: vocabulary, loadOverview } = useVocabulary();
const open = useOpenDecks(() => summary.value?.decks.map(({ id }) => id) ?? []);
const offer = useActionToast();
const { sourceName } = useStudySourceName();
const draft = useDeckDraft();

const trail = ref<Step[]>([]);
const step = computed(() => trail.value.at(-1) ?? 'ways');
const way = ref<DeckWay | null>(null);
const group = ref<ListGroup | null>(null);
const kanjiGroup = ref<KanjiGroupKind | null>(null);
const customKanji = ref('');
const editableCharsKey = ref('');
/** The one whose words are being chosen. */
const editing = ref('');
const pasted = ref('');
const order = ref<NewWordOrder>('list');
const typedName = ref('');
const name = computed({
  get: () => typedName.value,
  set: (value) => {
    typedName.value = value;
    isNamed.value = true;
  },
});
const isNamed = ref(false);
const level = ref<StartAnswer>('zero');
/** Which of their decks the words go to, null for a new one. What they were looking at goes to the first that is not only
 * for kana, unless they say another. */
const wantedDeck = ref<number | null>();
const into = computed({
  get: () => (wantedDeck.value === undefined && about.value.source ? (summary.value?.decks.find((one) => !isOnlyKana(one))?.id ?? null) : (wantedDeck.value ?? null)),
  set: (value) => {
    wantedDeck.value = value;
  },
});
const isOnlyKana = ({ sources }: Pick<StudyDeck, 'sources'>) => sources.length > 0 && sources.every(({ kana }) => kana);
const busy = ref(false);

/** What the window is about. It stays while it closes. */
const about = shallowRef(start.value ?? {});
/** Each time that it opens begins anew. */
const turn = ref(0);
watch(
  start,
  (now) => {
    if (!now) return;
    about.value = now;
    turn.value++;
    draft.clear();
    [way.value, group.value, kanjiGroup.value, customKanji.value, editableCharsKey.value, editing.value, pasted.value, typedName.value] =
      [null, null, null, '', '', '', '', ''];
    [isNamed.value, level.value, busy.value] = [false, 'zero', false];
    order.value = settings.value?.options.newOrder ?? 'list';
    wantedDeck.value = undefined;
    if (now.way === 'anki') {
      trail.value = ['anki'];
      return;
    }
    if (now.source?.kanji) {
      way.value = 'kanji';
      const initialKanji: KanjiSelection = {
        ...now.source.kanji,
        unit: now.source.kanji.unit ?? 'word',
      };
      const source: SourceName = { kanji: initialKanji };
      draft.add(source);
      editing.value = sourceKey(source);
      editableCharsKey.value = editing.value;
      trail.value = ['one'];
    } else if (now.source) {
      draft.add(now.source);
      editing.value = sourceKey(now.source);
      trail.value = ['one'];
    } else trail.value = ['ways'];
    if (now.way) choose(now.way);
    if (!summary.value) void study.load();
    void loadOverview();
  },
  { immediate: true },
);
function close() {
  start.value = null;
}

const deck = computed(() => summary.value?.decks.find(({ id }) => id === about.value.deck?.id) ?? null);
const here = computed(() => new Set(deck.value?.sources.map(sourceKey)));
const isHere = (source: SourceName) => here.value.has(sourceKey(source));
/** With the chosen ones they would have more sources than there are without Plus, in all their decks. */
const isOverLimit = computed(() => {
  const chosen = draft.sources.value.length;
  if (!summary.value || summary.value.plus || chosen === 0) return false;
  return summary.value.decks.reduce((all, { sources }) => all + sources.length, chosen) > MAX_SOURCES.free;
});
/** How the deck that gets them takes their words. */
const orderNow = computed({
  get: () => (deck.value ? (deck.value.settings.newOrder ?? settings.value?.options.newOrder ?? 'list') : order.value),
  set: (value) => {
    order.value = value;
  },
});
/** Nothing is known of what they know. */
const fromZero = computed(() => summary.value?.known === 0);
/** They have said it in the welcome or in their vocabulary, even if it was that they start from nothing. */
const hasSaidLevel = computed(() => typeof vocabulary.value?.frequencyBootstrapRank === 'number');
const asksLevel = computed(
  () => way.value !== 'kanji' && fromZero.value && !hasSaidLevel.value && summary.value?.decks.length === 0 && draft.sources.value.length > 0,
);

function go(next: Step) {
  trail.value = [...trail.value, next];
}
function back() {
  trail.value = trail.value.slice(0, -1);
}
function choose(chosen: DeckWay) {
  if (way.value !== chosen) {
    draft.clear();
    isNamed.value = false;
    typedName.value = '';
  }
  way.value = chosen;
  go(FIRST_STEPS[chosen]);
}

function chooseWords() {
  close();
  void router.push(localePath('/tools/vocabulary?tab=sources#anki-words'));
}

function openGroup(one: ListGroup) {
  group.value = one;
  go('group');
}
function openKanjiGroup(kind: KanjiGroupKind) {
  kanjiGroup.value = kind;
  if (kind === 'more') go('kanji-more');
  else if (kind === 'custom') go('kanji-custom');
  else go('kanji-group');
}
function edit(key: string) {
  editing.value = key;
  go('one');
}
function removeSource(key: string) {
  draft.remove(key);
  if (draft.sources.value.length === 0) trail.value = trail.value.slice(0, trail.value.indexOf('each'));
}
function updateKanji(next: KanjiSelection) {
  const prevKey = editing.value;
  const nextKey = draft.updateSource(prevKey, { kanji: next });
  editing.value = nextKey;
  if (editableCharsKey.value === prevKey) editableCharsKey.value = nextKey;
}
function readText(source: SourceName) {
  draft.clear();
  draft.add(source);
  edit(sourceKey(source));
}

const one = computed(() => draft.sources.value.find(({ key }) => key === editing.value) ?? null);
const options = computed({
  get: () => one.value?.options,
  set: (value) => {
    if (value) draft.setOptions(editing.value, value);
  },
});
/** Always in the same order, so that another one asks for nothing. The shows are asked for while they are being chosen, so
 * that the next step opens with its numbers. */
const wanted = computed(() => {
  if (step.value !== 'each' && step.value !== 'one' && step.value !== 'shows') return [];
  return [...draft.asked.value].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
});
const { counted, stateOf, retry } = useSourceCount(() => wanted.value);
const oneCount = computed(() => counted.value?.of.get(editing.value) ?? null);
/** None of them can be without words. */
const isReady = computed(() => {
  const keys = step.value === 'one' ? [editing.value] : draft.sources.value.map(({ key }) => key);
  return keys.every((key) => !stateOf(key).empty);
});

const text = useTemplateRef<{ read: () => void; isBusy: boolean }>('text');
const sync = useTemplateRef<{ step: string; chosen: string[]; busy: boolean; bring: () => Promise<string[]> }>('sync');
const customKanjiChars = computed(() => [...new Set(customKanji.value.match(/\p{Unified_Ideograph}/gu) ?? [])].join(''));
const chosenKanjiChars = computed(
  () => new Set(draft.sources.value.flatMap(({ source }) => (source.kanji?.characters ? [source.kanji.characters] : []))),
);
const activeKanjiGroup = computed<KanjiGroupKind | null>(() => {
  if (step.value === 'kanji-more') return 'more';
  if (step.value === 'kanji-custom') return 'custom';
  if (step.value === 'kanji-group') return kanjiGroup.value;
  return null;
});
const isKanjiStep = computed(() => ['kanji', 'kanji-more', 'kanji-group', 'kanji-custom'].includes(step.value));

/** What ends the step that they are on. */
function next() {
  if (step.value === 'kanji-custom') {
    const characters = customKanjiChars.value;
    if (!characters) return;
    const source: SourceName = {
      kanji: { name: t('study.kanji.custom'), characters, skill: 'writing', unit: 'word' },
    };
    draft.clear();
    draft.add(source);
    const key = sourceKey(source);
    editableCharsKey.value = key;
    edit(key);
    return;
  }
  const [first] = draft.sources.value;
  if (step.value === 'text') text.value?.read();
  else if (step.value === 'each') finishWords();
  else if (step.value !== 'one') {
    if (draft.sources.value.length > 1) go('each');
    else if (first) edit(first.key);
  } else if (trail.value.includes('each')) back();
  else finishWords();
}
/** A deck is theirs, and has many sources: it is not called like the first of them. */
function freeName() {
  const taken = new Set(summary.value?.decks.map(({ name: label }) => label));
  const usual = t('study.decks.firstName');
  let free = usual;
  for (let i = 2; taken.has(free); i++) free = `${usual} ${i}`;
  return free;
}
function finishWords() {
  if (about.value.deck) return void addTo(about.value.deck);
  if (!isNamed.value) typedName.value = freeName();
  go('name');
}
const nextName = computed(() => {
  if (step.value === 'one' && trail.value.includes('each')) return t('study.new.done');
  const isLast = about.value.deck && (step.value === 'one' || step.value === 'each');
  if (!isLast) return t('study.new.next');
  const count = draft.sources.value.length;
  return count > 1 ? t('study.new.addMany', { count }, count) : t('study.source.add');
});

const isOnStudy = () => route.path.replace(/\/$/, '') === localePath('/srs');
async function addTo({ id, name: deckName }: { id: number; name: string }) {
  busy.value = true;
  const isAdded = await study.addSources(id, draft.asked.value);
  busy.value = false;
  if (!isAdded) return;
  open.show(id);
  close();
  if (!isOnStudy()) offer(t('study.new.added', { name: deckName }), t('study.add.open'), () => router.push(localePath('/srs')));
}
async function create() {
  if (isOverLimit.value) return;
  const chosen = summary.value?.decks.find(({ id }) => id === into.value);
  if (chosen) return addTo(chosen);
  const deckName = name.value.trim();
  if (!deckName) return;
  busy.value = true;
  const isFirst = summary.value?.decks.length === 0;
  const sources = draft.asked.value;
  try {
    if (asksLevel.value) {
      await markLevel(level.value);
      void loadOverview(true);
    }
  } catch (error) {
    busy.value = false;
    return handleApiError('study:level-failed', error);
  }
  const isOwnOrder = (sources.length > 1 || way.value === 'kana') && order.value !== settings.value?.options.newOrder;
  const id = await study.createDeck({ name: deckName, sources, ...(isOwnOrder ? { settings: { newOrder: order.value } } : {}) });
  busy.value = false;
  if (id === null) return;
  if (isFirst) posthog.capture('study_started', { source: way.value ?? 'source', level: level.value === 'zero' ? 'none' : level.value });
  open.show(id, true);
  close();
  // The page behind says it, for the first one.
  if (sources.length === 0 || (isFirst && isOnStudy())) return;
  offer(t('study.new.ready', { name: deckName }), t('study.today.start'), () =>
    router.push(`${localePath('/srs/learn')}?deck=${id}`),
  );
}
/** One course of each is enough, whichever deck it is in. */
const hasKana = (characters: string) =>
  summary.value?.decks.some((one) => one.sources.some(({ kanji }) => kanji?.characters === characters)) ?? false;
/** The deck that the kana go to: both in one of their own, unless they are adding them to another. */
const kanaDeck = computed(
  () => about.value.deck ?? summary.value?.decks.find(isOnlyKana),
);
/** There is nothing to set of a course of kana. Hiragana goes first, whichever was pressed first. */
async function learnKana() {
  if (busy.value) return;
  const isHiragana = ({ kanji }: SourceName) => kanji?.characters === kanaCourse('hiragana');
  const courses = draft.sources.value.map(({ source }) => source).sort((a, b) => Number(isHiragana(b)) - Number(isHiragana(a)));
  if (courses.length === 0) return;
  draft.clear();
  for (const course of courses) draft.add(course);
  if (kanaDeck.value) return addTo(kanaDeck.value);
  name.value = t('study.new.ways.kana');
  order.value = 'list';
  await create();
}
async function bring() {
  const before = new Set(summary.value?.decks.map(({ id }) => id));
  busy.value = true;
  const names = (await sync.value?.bring()) ?? [];
  await study.load();
  busy.value = false;
  const made = summary.value?.decks.find(({ id }) => !before.has(id));
  if (made) open.show(made.id, true);
  close();
  const count = names.length;
  if (count > 0) offer(t('study.new.bringing', { count, name: names[0] ?? '' }, count));
}
function useForAll() {
  if (options.value) {
    const k = one.value?.source.kanji;
    draft.useForAll(options.value, k ? { skill: k.skill, unit: k.unit } : undefined);
  }
  back();
}
async function readFile(file: File) {
  handOverImport(file);
  close();
  await router.push(`${localePath('/srs/import')}?${new URLSearchParams(ANKI_FILE)}`);
}

const kanjiGroupTitles = computed<Record<KanjiGroupKind, string>>(() => ({
  kanken: t('kanjiIndex.byKanken'),
  jlpt: 'JLPT',
  school: t('study.kanji.groups.school'),
  more: t('study.kanji.groups.more'),
  wk: 'WaniKani',
  rtk: 'RTK',
  klc: 'KLC',
  jpdb: 'JPDB',
  frequency: t('myKanji.frequency'),
  strokes: t('kanjiIndex.byStrokes'),
  media: t('myKanji.media'),
  custom: t('study.kanji.custom'),
}));

const title = computed(() => {
  switch (step.value) {
    case 'kana':
      return t('study.new.ways.kana');
    case 'kanji':
      return t('study.new.ways.kanji');
    case 'kanji-more':
      return t('study.kanji.groups.more');
    case 'kanji-custom':
      return t('study.kanji.custom');
    case 'kanji-group':
      return kanjiGroup.value ? kanjiGroupTitles.value[kanjiGroup.value] : t('study.new.ways.kanji');
    case 'group':
      return group.value ? t(`study.new.groups.${group.value}`) : '';
    case 'one':
      return one.value ? sourceName(one.value.source) : '';
    case 'sync':
      return t(sync.value?.step === 'connect' ? 'study.new.titles.connect' : 'study.new.titles.sync');
    case 'ways':
      return t(about.value.deck ? 'study.source.add' : 'study.decks.new');
    case 'name':
      return t(way.value === 'empty' ? 'study.new.ways.empty' : about.value.source ? 'study.new.where' : 'study.decks.new');
    case 'anki':
      return t('study.new.anki.title');
    default:
      return t(`study.new.titles.${step.value}`);
  }
});
/** It is told once to whoever makes a deck: as they begin, or at its name if they came in further on. */
const hasTip = computed(() => !about.value.deck && step.value === (about.value.way || about.value.source ? 'name' : 'ways') && into.value === null);
const isChoosing = computed(() => ['shows', 'lists', 'group', 'kanji', 'kanji-more', 'kanji-group'].includes(step.value));
/** The other decks that what they were looking at can go to. */
const others = computed(() => (about.value.source ? (summary.value?.decks.map(({ id, name: label }) => ({ id, name: label })) ?? []) : undefined));
</script>

<template>
  <StudyWindow :open="start !== null" :title="title" :size="SIZES[step] ?? 'list'" :back="trail.length > 1" data-testid="study-new" :data-step="step" @back="back" @close="close">
    <StudyNewTip v-if="hasTip && summary && settings" />
    <!-- What they looked for is there when they come back. -->
    <KeepAlive :key="turn">
      <StudyNewShows v-if="step === 'shows'" :waiting="!summary || !settings" :has="draft.has" :is-here="isHere" :from-zero="fromZero" @toggle="draft.toggle" />
      <StudyNewKanji
        v-else-if="isKanjiStep && summary && settings"
        v-model:custom-text="customKanji"
        :group="activeKanjiGroup"
        :has="draft.has"
        :is-here="isHere"
        :chosen-by-characters="chosenKanjiChars"
        @open="openKanjiGroup"
        @toggle="draft.toggle"
      />
    </KeepAlive>
    <StudyNewKana v-if="step === 'kana' && summary && settings" :is-here="hasKana" :has="draft.has" :busy="busy" @toggle="draft.toggle" />
    <StudyNewAnki v-else-if="step === 'anki'" class="new-deck__ways" @words="chooseWords" @sync="go('sync')" @file="go('file')" />
    <StudyNewSync v-else-if="step === 'sync'" ref="sync" />
    <div v-else-if="step === 'file'" class="new-deck__ways">
      <StudyNewDrop :title="t('study.new.anki.drop')" :about="t('study.new.anki.dropAbout')" accept=".apkg,.colpkg" test-id="study-new-file" class="new-deck__file" @file="readFile" />
      <p class="new-deck__hint">{{ t('study.new.anki.dropHint') }}</p>
    </div>
    <div v-else-if="step !== 'shows' && (!summary || !settings)" class="nd-spinner new-deck__wait" role="status" :aria-label="t('study.loading')" />
    <StudyNewWays v-else-if="step === 'ways'" :only-sources="Boolean(about.deck)" @choose="choose" />
    <StudyNewLists v-else-if="step === 'lists' || step === 'group'" :group="step === 'group' ? group : null" :has="draft.has" :is-here="isHere" :from-zero="fromZero" @open="openGroup" @toggle="draft.toggle" />
    <StudyNewText v-else-if="step === 'text'" ref="text" v-model="pasted" @ready="readText" />
    <StudyNewEach v-else-if="step === 'each'" v-model:order="orderNow" :sources="draft.sources.value" :counted="counted" :is-new="!about.deck" @open="edit" @remove="removeSource" @move="draft.move" />
    <StudySourceSettings
      v-else-if="step === 'one' && one && options"
      v-model="options"
      :source="one.source"
      :counted="oneCount"
      :mixed="isMixed(orderNow, draft.sources.value.length + (deck?.sources.length ?? 0))"
      :plus="summary?.plus ?? true"
      :editable-kanji="Boolean(one.source.kanji)"
      :editable-characters="Boolean(one.source.kanji && editableCharsKey === editing)"
      @update:kanji="updateKanji"
    />
    <StudyNewName v-else-if="step === 'name'" v-model:name="name" v-model:into="into" v-model:level="level" :decks="others" :is-empty="draft.sources.value.length === 0" :asks-level="asksLevel" @done="create" />

    <template v-if="isOverLimit" #note>
      <StudyPlusNote
        :title="t('study.plus.sources', { count: MAX_SOURCES.free })"
        :text="t('study.plus.sourcesMore', { count: MAX_SOURCES.plus })"
        feature="study_sources"
        placement="study_new"
        apart
      />
    </template>
    <template v-if="isChoosing && (step === 'shows' || draft.sources.value.length > 0)" #foot>
      <div v-if="draft.sources.value.length > 0" class="new-deck__chosen">
        <StudySourceCover v-for="{ key, source } in draft.sources.value.slice(0, COVERS)" :key="key" :source="source" class="new-deck__cover" />
        <span>{{ t('study.new.chosen', { count: draft.sources.value.length }, draft.sources.value.length) }}</span>
      </div>
      <button type="button" class="nd-btn-accent" :disabled="isOverLimit || draft.sources.value.length === 0" data-testid="study-new-next" @click="next">{{ t('study.new.next') }}</button>
    </template>
    <template v-else-if="step === 'kana'" #foot>
      <button type="button" class="nd-btn-accent" :disabled="busy || isOverLimit || draft.sources.value.length === 0" data-testid="study-new-kana" @click="learnKana">
        {{ t(kanaDeck ? 'study.source.add' : 'study.new.create') }}
      </button>
    </template>
    <template v-else-if="step === 'kanji-custom'" #foot>
      <p v-if="customKanjiChars" class="new-deck__kanji-note">
        {{ t('study.kanji.count', { count: formatNumber(Array.from(customKanjiChars).length) }) }}
      </p>
      <button type="button" class="nd-btn-accent" :disabled="!customKanjiChars" data-testid="study-new-next" @click="next">
        {{ t('study.new.next') }}
      </button>
    </template>
    <template v-else-if="step === 'text'" #foot>
      <button type="button" class="nd-btn-accent" :disabled="!pasted.trim() || text?.isBusy" data-testid="study-new-next" @click="next">{{ t('study.new.next') }}</button>
    </template>
    <template v-else-if="step === 'sync' && sync?.step === 'choose'" #foot>
      <button type="button" class="nd-btn-accent" :disabled="busy || sync.busy || sync.chosen.length === 0" data-testid="study-new-bring" @click="bring">
        {{ sync.chosen.length > 1 ? t('study.new.addDecks', { count: sync.chosen.length }, sync.chosen.length) : t('study.new.addDeck') }}
      </button>
    </template>
    <template v-else-if="step === 'sync' && (sync?.step === 'connect' || sync?.step === 'reading')" #foot>
      <p class="new-deck__waiting" role="status"><span class="nd-spinner" aria-hidden="true" />{{ t('study.new.connect.waiting') }}</p>
    </template>
    <template v-else-if="step === 'each' || step === 'one'" #foot>
      <p v-if="step === 'one' && one?.source.kanji && !one.source.kanji.unit" class="new-deck__kanji-note">
        {{ t('study.kanji.count', { count: formatNumber(Array.from(one.source.kanji.characters).length) }) }}
      </p>
      <StudySourceCount v-else :state="stateOf(step === 'one' ? editing : undefined)" @retry="retry" />
      <button v-if="step === 'one' && draft.sources.value.length > 1 && options" type="button" class="nd-btn nd-study-btn" data-testid="study-new-for-all" @click="useForAll">{{ t('study.new.forAll') }}</button>
      <button
        type="button"
        class="nd-btn-accent"
        :disabled="busy || isOverLimit || !isReady || Boolean(step === 'one' && one?.source.kanji && !one.source.kanji.characters)"
        data-testid="study-new-next"
        @click="next"
      >
        {{ nextName }}
      </button>
    </template>
    <template v-else-if="step === 'name'" #foot>
      <button type="submit" form="nd-study-new-name" class="nd-btn-accent" :disabled="busy || isOverLimit || (into === null && !name.trim())" data-testid="study-new-create">
        {{ t(into === null ? 'study.new.create' : 'study.source.add') }}
      </button>
    </template>
  </StudyWindow>
</template>

<style scoped>
.new-deck__wait {
  margin: 48px auto;
}

.new-deck__ways {
  display: grid;
  gap: 12px;
}

.new-deck__file {
  min-height: 200px;
}

.new-deck__hint {
  font-size: 13px;
  line-height: 20px;
  color: var(--ink-muted);
}

.new-deck__chosen {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 4px;
  margin-inline-end: auto;
  white-space: nowrap;
  color: var(--ink-muted);
}

.new-deck__chosen span:last-child {
  margin-inline-start: 8px;
}

.new-deck__cover {
  width: 24px;
  border-radius: 3px;
}

.new-deck__waiting {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-inline-end: auto;
  color: var(--ink-muted);
}

.new-deck__kanji-note {
  margin-inline-end: auto;
  font-size: 14px;
  color: var(--ink-muted);
}
</style>
