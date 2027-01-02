<script setup lang="ts">
import { mdiMagnify, mdiSync } from '@mdi/js';
import { handleApiError } from '~/utils/apiError';
import { type SaidWordChange, saidWordsApi } from '~/utils/saidWords';
import {
  CARDS_PER_PAGE,
  type CardChange,
  type CardListing,
  type CardPage,
  changeListing,
  canSelectCard,
  listingQuery,
  readListing,
  studyCardsApi,
} from '~/utils/studyCards';
import { sendWhatWaits } from '~/utils/studyQueue';
import { vocabularyPath } from '~/utils/vocabularyDoor';
import { glossLanguageFor } from '~/utils/wordCard';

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
const { sourceName } = useStudySourceName();

useSeoMeta({ title: () => `${t('study.nav.browse')} · ${t('study.title')}` });

const listing = computed(() => readListing(route.query));
const listed = computed(() => JSON.stringify(listing.value));
const mounted = ref(false);
/** The card open over the list, only in the browser: its window has nothing to show before. */
const openKey = computed(() => (mounted.value && typeof route.query.card === 'string' && route.query.card) || null);

const actions = useCardActions((from, to) => {
  if (selected.value.has(from)) {
    select([from], false);
    select([to], true);
  }
  if (openKey.value === from) return router.replace({ query: { ...route.query, card: to } });
});
const { changes } = actions;
const details = useCardDetails(changes);
const study = useStudy();

/** Another list, from its first page unless the change says which. */
function go(change: Partial<CardListing>) {
  const { card } = route.query;
  const query = listingQuery(changeListing(listing.value, change));
  // What is typed looks among the changed words while they are what it shows.
  if (isChanged.value && 'q' in change && !('filter' in change)) query.filter = 'changed';
  return router.replace({ query: card ? { ...query, card } : query });
}
const openCard = (card: string) => router.replace({ query: { ...route.query, card } });

const found = ref<CardPage | null>(null);
const loading = ref(false);
const failed = ref(false);
const pagesOf = (total: number) => Math.max(1, Math.ceil(total / CARDS_PER_PAGE));
const pages = computed(() => pagesOf(found.value?.total ?? 0));
const pageKeys = computed(() => found.value?.cards.map((card) => card.key) ?? []);
let request: AbortController | undefined;
/** The reader goes from one card to the next, and the next one is in the page that is on its way. */
let entering: -1 | 1 | null = null;

async function load() {
  request?.abort();
  const turn = new AbortController();
  request = turn;
  loading.value = true;
  failed.value = false;
  try {
    await sendWhatWaits(Number(user.userId));
    const page = await studyCardsApi.list(listing.value, glossLanguageFor(locale.value), turn.signal);
    if (turn.signal.aborted) return;
    // The last page can be left empty by what was just done to its cards.
    const last = pagesOf(page.total);
    if (listing.value.page > last) {
      await go({ page: last });
      return;
    }
    found.value = page;
    const next = page.cards.at(entering === -1 ? -1 : 0);
    if (entering && next && openKey.value) void openCard(next.key);
    entering = null;
  } catch (error) {
    if (turn.signal.aborted) return;
    failed.value = true;
    entering = null;
    handleApiError('study:cards-failed', error, { toastKey: false });
  } finally {
    if (request === turn) loading.value = false;
  }
}
onMounted(() => {
  mounted.value = true;
  void load();
  void study.load();
});
onBeforeUnmount(() => request?.abort());
watch([listed, changes], load);

const { decks, nameOf } = useCardDecks(() => study.summary.value?.decks ?? [], found);
const sourceListed = computed(() =>
  study.summary.value?.decks.flatMap((deck) => deck.sources).find(({ id }) => id === listing.value.source),
);
const sourceShown = computed(() => (sourceListed.value ? sourceName(sourceListed.value) : ''));

/** What our model changed in the words of the title that the list shows, for an admin to look through. */
const mediaListed = computed(() => (user.isAdmin && sourceListed.value?.media?.publicId) || null);
const changedWords = shallowRef<SaidWordChange[]>([]);
watch(
  mediaListed,
  async (media) => {
    changedWords.value = [];
    if (!media) return;
    try {
      const { changes: found } = await saidWordsApi.list(media, glossLanguageFor(locale.value));
      if (mediaListed.value === media) changedWords.value = found;
    } catch (error) {
      handleApiError('study:said-words-failed', error, { toastKey: false });
    }
  },
  { immediate: true },
);
const isChanged = computed(() => route.query.filter === 'changed' && changedWords.value.length > 0);
const changedShown = computed(() =>
  mediaListed.value ? { count: changedWords.value.length, isOn: isChanged.value } : undefined,
);
const showChanged = () => router.replace({ query: { source: listing.value.source, filter: 'changed' } });

const list = useTemplateRef<HTMLElement>('list');
/** The arrows go through the list, as in Anki. */
function step(event: KeyboardEvent, by: -1 | 1) {
  const links = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('.card-row__link')];
  const at = links.indexOf(document.activeElement as HTMLElement);
  const next = links[at + by];
  if (at < 0 || !next) return;
  event.preventDefault();
  next.focus();
}

const selected = shallowRef<ReadonlySet<string>>(new Set());
const unselect = () => {
  selected.value = new Set();
};
function select(keys: string[], on: boolean) {
  const next = new Set(selected.value);
  for (const key of keys) {
    if (on) next.add(key);
    else next.delete(key);
  }
  selected.value = next;
}
/** Those that something can be done with here. */
const selectable = (key: string) => canSelectCard(key, listing.value.filter === 'next');
const ownKeys = computed(() => pageKeys.value.filter(selectable));
const hasKanji = computed(() => [...selected.value].some((key) => (key.startsWith('kanji:') || key.endsWith(':writing'))));
const selectedHere = computed(() => ownKeys.value.filter((key) => selected.value.has(key)).length);
const isPicking = computed(() => selected.value.size > 0 || actions.progress.value !== null);
watch(
  () => {
    const { q, filter, mark, from, deck, source } = listing.value;
    return JSON.stringify([q, filter, mark, from, deck, source]);
  },
  unselect,
);

async function selectAll() {
  const asked = listed.value;
  try {
    const { keys } = await studyCardsApi.keys(listing.value);
    if (listed.value === asked) selected.value = new Set(keys.filter(selectable));
  } catch (error) {
    handleApiError('study:cards-select-failed', error);
  }
}

/** What was pressed goes away with the selection, and the keyboard goes back to the list. */
async function backToList() {
  await nextTick();
  if (document.activeElement === document.body) list.value?.focus({ preventScroll: true });
}
function clear() {
  unselect();
  void backToList();
}

/** What could not be done stays selected, to try again. */
async function act(action: CardChange, keys: string[]) {
  select(await actions.act(action, keys), false);
  void backToList();
}
const isNext = computed(() => listing.value.filter === 'next');
/** Done from the window over the list. A word without a card has no card to go on looking at. */
function actOnOpen(action: CardChange, key: string) {
  const withoutCard = isNext.value || details.peek(key, isNext.value)?.detail?.addedFrom === null;
  void act(action, [key]);
  if (withoutCard) close();
}

/** The window that asks for the deck of the selected cards. */
const choosingDeck = ref(false);
async function toDeck(id: number, keys: string[]) {
  choosingDeck.value = false;
  select(await actions.toDeck(keys, id, nameOf(id)), false);
  void backToList();
}

watch(
  () => user.userId,
  (id) => {
    found.value = null;
    actions.forget();
    unselect();
    if (id) void load();
    else void router.replace(localePath('/srs'));
  },
);

/** Where the open card is in the page. Once it is not in the list, where it was: the ones around it are still the next. */
const at = ref(-1);
const isListed = computed(() => pageKeys.value.includes(openKey.value ?? ''));
watch(
  [openKey, pageKeys],
  () => {
    if (isListed.value) at.value = pageKeys.value.indexOf(openKey.value ?? '');
    else if (!openKey.value) at.value = -1;
  },
  { immediate: true },
);
const place = computed(() => {
  if (!isListed.value || !found.value) return '';
  const number = (listing.value.page - 1) * CARDS_PER_PAGE + at.value + 1;
  return t('study.cards.place', { number: formatNumber(number), total: formatNumber(found.value.total) });
});
const openRow = computed(() => found.value?.cards.find(({ key }) => key === openKey.value));
const placeOf = (by: -1 | 1) => at.value + (by < 0 ? -1 : isListed.value ? 1 : 0);
const hasBefore = computed(() => at.value >= 0 && (at.value > 0 || listing.value.page > 1));
const hasAfter = computed(
  () => at.value >= 0 && (placeOf(1) < pageKeys.value.length || listing.value.page < pages.value),
);
function stepCard(by: -1 | 1) {
  if (loading.value) return;
  const key = pageKeys.value[placeOf(by)];
  if (key) {
    void openCard(key);
    return;
  }
  entering = by;
  void go({ page: listing.value.page + by });
}
/** The ones around the open card, for the arrows to find them here. */
watch([openKey, pageKeys], async ([key]) => {
  if (!key) return;
  await details.read(key, isNext.value).catch(() => null);
  if (openKey.value !== key || at.value < 0) return;
  const after = placeOf(1);
  for (const place of [after, after + 1, placeOf(-1)]) {
    const near = pageKeys.value[place];
    if (near) details.warm(near, isNext.value);
  }
});

function close() {
  const { card: _, ...query } = route.query;
  // Opened from this list, going back leaves no extra step behind; opened by its address, there is nothing to go back to.
  if (window.history.state?.back === router.resolve({ query }).fullPath) router.back();
  else void router.replace({ query });
}

async function turnTo(page: number) {
  await go({ page });
  list.value?.focus({ preventScroll: true });
  list.value?.scrollIntoView({ block: 'start' });
}

const range = computed(() => {
  const { total, cards } = found.value ?? { total: 0, cards: [] };
  if (pages.value === 1) return t('study.cards.count', { count: formatNumber(total) }, total);
  const first = (listing.value.page - 1) * CARDS_PER_PAGE + 1;
  return t('study.cards.range', {
    from: formatNumber(first),
    to: formatNumber(first + cards.length - 1),
    total: formatNumber(total),
  });
});
const EVERYTHING = { q: '', filter: 'all', mark: null, from: null, deck: null, source: null } as const;
const filtered = computed(() => {
  const { q, filter, mark, from, deck, source } = listing.value;
  return q !== '' || filter !== 'all' || (mark ?? from ?? deck ?? source) !== null;
});
/** There is nothing to look for: no card, and none that they took out. */
const isEmpty = computed(() => {
  if (filtered.value || !found.value) return false;
  const { all, removed } = found.value.counts;
  return all + removed === 0;
});
const spoken = computed(() => {
  if (selected.value.size > 0) {
    return t('study.cards.selected', { count: formatNumber(selected.value.size) }, selected.value.size);
  }
  if (!found.value || failed.value) return '';
  if (isEmpty.value) return t('study.cards.empty.title');
  return found.value.total > 0 ? range.value : t('study.cards.none.title');
});

/** With no card yet, the words they already knew are in My vocabulary, and their Anki can be reviewed here too. Said only
 * to whoever brought words from somewhere else; asked only then, since few readers see this. */
const { overview, loadOverview } = useVocabulary();
const ankiDoor = useAnkiDoor();
watch(isEmpty, (empty) => empty && void loadOverview(), { immediate: true });
const brought = computed(() => {
  const sources = overview.value?.sources.filter(({ source, count }) => source !== 'nadeshiko' && count > 0) ?? [];
  if (!overview.value || sources.length === 0) return null;
  const anki = sources.some(({ source }) => source === 'anki');
  const from = anki ? (sources.length > 1 ? 'ankiAndMore' : 'anki') : 'elsewhere';
  return { known: overview.value.counts.known, anki, from };
});
</script>

<template>
  <StudyArea :page="t('study.nav.browse')">
    <p class="sr-only" role="status">{{ spoken }}</p>

    <section v-if="isEmpty && found" class="nd-study-box cards-none" data-testid="study-cards-empty">
      <h2>{{ t('study.cards.empty.title') }}</h2>
      <p>{{ t('study.cards.empty.about') }}</p>
      <div>
        <button v-if="found.counts.next > 0" type="button" class="nd-btn nd-study-btn" data-testid="study-cards-show-next" @click="go({ filter: 'next' })">
          {{ t('study.cards.none.next', { count: formatNumber(found.counts.next) }, found.counts.next) }}
        </button>
        <NuxtLink :to="localePath('/srs')" class="nd-btn nd-study-btn">{{ t('study.cards.empty.lists') }}</NuxtLink>
      </div>
      <div v-if="brought && (brought.known > 0 || brought.anki)" class="cards-none__brought" data-testid="study-cards-brought">
        <p v-if="brought.known > 0">
          {{ t('study.cards.empty.here') }}
          <i18n-t :keypath="`study.cards.empty.known.${brought.from}`" :plural="brought.known" tag="span" scope="global">
            <template #count>{{ formatNumber(brought.known) }}</template>
            <template #vocabulary>
              <NuxtLink :to="localePath(vocabularyPath('browse'))" data-testid="study-cards-vocabulary">{{ t('navbar.buttons.myVocabulary') }}</NuxtLink>
            </template>
          </i18n-t>
        </p>
        <NuxtLink v-if="brought.anki" :to="localePath(ankiDoor.path.value)" class="nd-btn nd-study-btn" data-testid="study-cards-anki">
          <UiBaseIcon :path="mdiSync" :size="16" />{{ t('ankiDeck.title') }}
        </NuxtLink>
      </div>
    </section>

    <template v-else>
      <StudyHistoryViews />
      <StudyCardsFilters :listing="listing" :decks="decks" :found="found" :changed="changedShown" @change="go" @changed="showChanged" />
      <StudyCardsChips :listing="listing" :found="found" :source="sourceShown" :changed="changedShown" @change="go" @changed="showChanged" />

      <section v-if="isChanged && mediaListed" class="nd-study-box cards-list" :aria-label="t('study.cards.changed.title')">
        <StudyCardsChanged v-model="changedWords" :media="mediaListed" :q="listing.q" />
      </section>
      <section
        v-else
        ref="list"
        class="nd-study-box cards-list"
        :class="{ 'is-loading': loading && found }"
        :aria-busy="loading"
        :aria-label="t('study.nav.browse')"
        tabindex="-1"
        @keydown.down="step($event, 1)"
        @keydown.up="step($event, -1)"
      >
        <div v-if="found && (found.cards.length > 0 || isPicking)" class="cards-list__top">
          <StudyCardsSelectionBar
            v-if="isPicking"
            :selected="selected.size"
            :has-kanji="hasKanji"
            :total="found.own"
            :whole="ownKeys.length > 0 && selectedHere === ownKeys.length"
            :some="selectedHere > 0"
            :filter="listing.filter"
            :actions="actions"
            :has-decks="decks.length > 1"
            @act="(action: CardChange) => act(action, [...selected])"
            @deck="choosingDeck = true"
            @page="(on: boolean) => select(ownKeys, on)"
            @all="selectAll"
            @clear="clear"
          />
          <StudyCardsHead v-else :listing="listing" :can-pick="ownKeys.length > 0" @sort="go" @pick="select(ownKeys, true)" />
        </div>

        <div v-if="failed" class="cards-none" role="alert">
          <p>{{ t('study.review.loadFailed') }}</p>
          <div><button type="button" class="nd-btn nd-study-btn" @click="load">{{ t('study.review.retry') }}</button></div>
        </div>
        <StudyCardsSkeleton v-else-if="!found" />
        <div v-else-if="found.cards.length === 0" class="cards-none" data-testid="study-cards-none">
          <p>{{ t('study.cards.none.title') }}</p>
          <div v-if="filtered">
            <button type="button" class="nd-btn nd-study-btn" data-testid="study-cards-show-all" @click="go(EVERYTHING)">{{ t('study.cards.none.clear') }}</button>
            <!-- A word they know needs no card: it may be in My vocabulary. -->
            <NuxtLink
              v-if="listing.q"
              :to="localePath(vocabularyPath('browse', { q: listing.q }))"
              class="nd-btn nd-study-btn"
              data-testid="study-cards-in-vocabulary"
            >
              <UiBaseIcon :path="mdiMagnify" :size="16" />{{ t('study.cards.none.inVocabulary', { word: listing.q }) }}
            </NuxtLink>
          </div>
        </div>
        <template v-else>
          <ul class="cards-list__rows" data-testid="study-cards-list">
            <StudyCardsRow
              v-for="(card, i) in found.cards"
              :key="card.key"
              :card="card"
              :place="isNext ? formatNumber((listing.page - 1) * CARDS_PER_PAGE + i + 1) : undefined"
              :picking="isPicking"
              :selected="selected.has(card.key)"
              @near="details.warm(card.key, isNext)"
              @update:selected="(on: boolean) => select([card.key], on)"
            />
          </ul>
          <StudyCardsFoot :range="range" :page="listing.page" :pages="pages" @go="turnTo" />
        </template>
      </section>
      <StudyCardsDeckPicker :open="choosingDeck" :decks="decks" @close="choosingDeck = false" @choose="toDeck($event, [...selected])" />
    </template>

    <StudyCardsDetail
      :card-key="openKey"
      :row="openRow"
      :details="details"
      :actions="actions"
      :decks="decks"
      :next="isNext"
      :place="place"
      :before="hasBefore"
      :after="hasAfter"
      @act="actOnOpen"
      @deck="(id: number, key: string) => toDeck(id, [key])"
      @open="openCard"
      @step="stepCard"
      @close="close"
    />
  </StudyArea>
</template>

<style scoped>
/* Its corners cut what it holds, and its first and last lines stay in sight with the page. */
.cards-list {
  overflow: clip;
  outline: none;
}

.cards-list.is-loading .cards-list__rows {
  opacity: 0.55;
  transition: opacity 0.15s ease 0.25s;
}

.cards-list__top {
  position: sticky;
  z-index: 2;
  top: 0;
  border-bottom: 1px solid var(--line);
  background: var(--study-panel);
}

/* What gets the focus stays clear of them. */
.cards-list__rows :deep(:is(a, input)) {
  scroll-margin-block: 60px;
}

.cards-none {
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

.cards-none h2 {
  font-size: 17px;
  font-weight: 600;
  color: var(--ink);
}

.cards-none p {
  max-width: 44ch;
}

.cards-none > div {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 4px;
}

.cards-none .nd-btn {
  height: 40px;
  border-radius: 8px;
}

/* Under the empty list: what they knew before, in My vocabulary, and their Anki. */
.cards-none > .cards-none__brought {
  display: flex;
  max-width: 440px;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  margin-top: 8px;
  padding: 14px 16px 16px;
  border-radius: 10px;
  background: var(--surface-hover);
}

.cards-none__brought a:not(.nd-btn) {
  font-weight: 600;
  color: var(--ink);
  text-decoration: underline;
  text-decoration-color: var(--ink-faint);
  text-underline-offset: 3px;
}
</style>
