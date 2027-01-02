// @vitest-environment happy-dom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, test, expect, beforeEach, vi } from 'vitest';
import { reactive, ref } from 'vue';
import type { AnkiLink, AnkiNames } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { ankiLink } from '../../../test/anki-addon-server';
import { studyComponents, studyStubs } from '../../../test/study-components';
import VocabularyFilters from '~/components/vocabulary/Filters.vue';
import WordMenu from '~/components/study/WordMenu.vue';
import WordState from '~/components/study/WordState.vue';
import AnkiAddonCards from '~/components/user/AnkiAddonCards.vue';

const requested = ref('');
const titleContext = ref<{ path: string; title: string } | null>(null);
const navigateTo = vi.fn();
const setComprehensionFilter = vi.fn();
vi.stubGlobal('navigateTo', navigateTo);
vi.stubGlobal('useState', (key: string, init: () => unknown) =>
  key === 'anki-import-requested' ? requested : key === 'vocabulary-title-context' ? titleContext : ref(init()),
);
vi.stubGlobal('ankiStore', () => ({
  activeProfile: {
    deck: 'Mining',
    model: 'Lapis',
    serverAddress: 'http://localhost:8877',
    fields: [
      { key: 'Term', value: '{word}' },
      { key: 'Kana', value: '{word-reading}' },
    ],
  },
}));
const route = reactive({ query: {} as Record<string, string>, hash: '' });
const replace = vi.fn();
vi.stubGlobal('useRoute', () => route);
/** Where the reader was on this site before; null when they came from elsewhere. */
const historyState = { back: '' as string | null };
vi.stubGlobal('useRouter', () => ({ replace, options: { history: { state: historyState } } }));
const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
vi.stubGlobal('useI18n', () => ({
  locale: ref('en'),
  t: (k: string, values?: { title?: string; sets?: string }) => k + (values?.title ?? values?.sets ?? ''),
}));
vi.stubGlobal('useFormat', () => ({ formatNumber: (n: number) => String(n) }));
vi.stubGlobal('useLocalePath', () => (p: string) => p);
vi.stubGlobal('usePhone', () => ref(false));
const capture = vi.fn();
vi.stubGlobal('usePostHog', () => ({ capture }));
vi.stubGlobal('definePageMeta', vi.fn());
vi.stubGlobal('useSeoMeta', vi.fn());
/** No Anki has our add-on, until a test says so. */
const addon = {
  newest: ref<AnkiLink | null>(null),
  names: ref<AnkiNames | null>(null),
  isLinked: ref(false),
  options: ref({ words: true, reviews: true }),
  ensure: vi.fn(async () => true),
  setWords: vi.fn(async () => true),
};
vi.stubGlobal('useAnkiAddon', () => addon);
const newDeck = ref(null);
vi.stubGlobal('useNewDeck', () => newDeck);
const study = vi.fn(async () => true);
const choose = vi.fn();
vi.stubGlobal('useStudyWords', () => ({ study, choose }));
vi.stubGlobal('useWordPlace', () => ({ placeOf: () => 'JLPT N5', deckOf: () => '' }));

const overview = ref<any>(null);
const wordSets = ref<any[]>([]);
const unmatched = ref<any[]>([]);
const loading = ref(false);
const working = ref(false);
const ankiProgress = ref<any>(null);
const wordChanges = ref(0);
const hasProfile = ref(false);
/** Where each word of a Word Set or of a search is studied, as the server says. */
const wordStates = ref<Record<number, any>>({});
const loadWordStates = vi.fn(async (ids: number[]) => {
  wordStates.value = {
    ...wordStates.value,
    ...Object.fromEntries(ids.map((id) => [id, serverStates[id]]).filter(([, one]) => one)),
  };
});
let serverStates: Record<number, any> = {};

const loadOverview = vi.fn();
const loadWordSets = vi.fn();
const loadUnmatched = vi.fn();
const setBootstrapRank = vi.fn(async (_rank: number | null) => true);
const setLevel = vi.fn(async (_level: string) => true);
const subscribeWordSet = vi.fn();
const markWord = vi.fn();
const markWordsBulk = vi.fn();
const importJitenFile = vi.fn();
const importTextList = vi.fn();
const importJpdb = vi.fn();
const importWaniKani = vi.fn();
const importFromAnkiConnect = vi.fn();
const saveAlias = vi.fn();
const dismissNonWordUnmatched = vi.fn();
const clearSource = vi.fn();
const forgetDeletedDeck = vi.fn();
const resetAll = vi.fn();

vi.mock('~/composables/useVocabulary', () => ({
  useVocabulary: () => ({
    overview,
    wordSets,
    unmatched,
    loading,
    working,
    ankiProgress,
    setComprehensionFilter,
    hasProfile,
    loadOverview,
    loadWordSets,
    loadUnmatched,
    setBootstrapRank,
    setLevel,
    subscribeWordSet,
    wordChanges,
    wordStates,
    loadWordStates,
    markWord,
    markWordsBulk,
    importJitenFile,
    importTextList,
    importJpdb,
    importWaniKani,
    importFromAnkiConnect,
    saveAlias,
    dismissNonWordUnmatched,
    clearSource,
    forgetDeletedDeck,
    resetAll,
  }),
}));

import VocabularyPage from './vocabulary.vue';

function makeOverview(over: Record<string, unknown> = {}) {
  return {
    enabled: true,
    revision: 2,
    frequencyBootstrapRank: 800,
    counts: { known: 450, learning: 30, ignored: 10, leeches: 4, manualMarks: 5, activeWordSets: 1 },
    sources: [
      { source: 'anki', count: 400, updatedAt: '2026-12-05T00:00:00Z' },
      { source: 'manual', count: 5, updatedAt: '2026-12-05T00:00:00Z' },
    ],
    ankiConfig: {
      decks_query: 'deck:Mining',
      note_type: 'Kaishi',
      word_field: 'Word',
      reading_field: 'Reading',
      mature_interval_days: 21,
      include_suspended: false,
      last_refresh_at: new Date().toISOString(),
      last_full_read_at: new Date().toISOString(),
    },
    unmatchedByReason: { no_match: 2 },
    access: { unlimited: true },
    ...over,
  };
}

const mounted: VueWrapper[] = [];
function mountPage() {
  const page = mount(VocabularyPage, {
    global: {
      mocks: { $t: (k: string) => k },
      components: {
        ...studyComponents,
        VocabularyFilters,
        UserAnkiAddonCards: AnkiAddonCards,
        StudyWordState: WordState,
        StudyWordMenu: WordMenu,
      },
      stubs: {
        ...studyStubs,
        UiCallout: { template: '<div><slot /></div>' },
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        CommonBaseModal: { props: ['open'], template: '<div v-if="open"><slot /></div>' },
        CommonConfirmModal: true,
        SearchDropdownContainer: { template: '<div><slot /><slot name="content" /></div>' },
        SearchDropdownMainButton: {
          props: ['testId'],
          template: '<button type="button" :data-testid="testId"><slot /></button>',
        },
      },
    },
  });
  mounted.push(page);
  return page;
}
afterEach(() => {
  for (const page of mounted.splice(0)) if (page.exists()) page.unmount();
});

beforeEach(() => {
  vi.clearAllMocks();
  route.query = {};
  route.hash = '';
  newDeck.value = null;
  historyState.back = '';
  loading.value = false;
  working.value = false;
  ankiProgress.value = null;
  hasProfile.value = true;
  wordStates.value = {};
  serverStates = {};
  addon.newest.value = null;
  addon.names.value = null;
  addon.isLinked.value = false;
  overview.value = makeOverview();
  wordSets.value = [
    { id: 1, slug: 'jlpt-n5', name: 'JLPT N5', description: 'Basic', wordCount: 800, subscriptionState: 'known' },
    { id: 2, slug: 'jlpt-n4', name: 'JLPT N4', description: 'Elem', wordCount: 700, subscriptionState: null },
  ];
  unmatched.value = [
    {
      id: 10,
      source: 'anki',
      noteId: 1,
      raw: 'ねこ',
      reason: 'no_match',
      candidates: [1001],
      candidateDetails: [{ wordId: 1001, headword: '猫', reading: 'ねこ', gloss: 'cat', rank: 500 }],
      createdAt: '2026-12-05T00:00:00Z',
    },
  ];
  loadOverview.mockResolvedValue(overview.value);
  loadWordSets.mockResolvedValue(wordSets.value);
  loadUnmatched.mockResolvedValue(unmatched.value);
  fetchMock.mockResolvedValue({
    words: [
      {
        wordId: 1001,
        headword: '猫',
        reading: 'ねこ',
        gloss: 'cat',
        rank: 500,
        jlpt: 'N5',
        state: 'known',
        source: 'anki',
        sourceLabel: null,
        lapses: 0,
      },
      {
        wordId: 1002,
        headword: '犬',
        reading: 'いぬ',
        gloss: 'dog',
        rank: 600,
        jlpt: 'N5',
        state: 'learning',
        source: 'manual',
        sourceLabel: null,
        lapses: 6,
        isLeech: true,
        cardCount: 2,
        suspendedCount: 1,
      },
    ],
    total: 2,
  });
});

describe('studio/vocabulary.vue', () => {
  test('opens related forms from the vocabulary tabs', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await wrapper
      .get('nav')
      .findAll('button')
      .find((b) => b.text().includes('mining.menu.preferences'))!
      .trigger('click');
    expect(wrapper.find('[data-testid="derivation-groups"]').exists()).toBe(true);
    expect(replace).toHaveBeenCalledWith({ query: { tab: 'preferences' }, hash: '' });
    wrapper.unmount();
  });

  test('opens preferences from a bookmark before importing words', async () => {
    route.query = { tab: 'preferences' };
    hasProfile.value = false;
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-testid="derivation-groups"]').exists()).toBe(true);
    await wrapper.get('nav').findAll('button')[1]!.trigger('click');
    await wrapper.get('nav button').trigger('click');
    expect(wrapper.text()).toContain('vocabulary.onboarding.subtitle');
    wrapper.unmount();
  });

  test('renders onboarding when user has no profile and applies a preset', async () => {
    hasProfile.value = false;
    overview.value = makeOverview({
      frequencyBootstrapRank: null,
      counts: { known: 0, learning: 0, ignored: 0, manualMarks: 0, activeWordSets: 0 },
      sources: [],
    });

    const wrapper = mountPage();
    await flushPromises();

    expect(loadOverview).toHaveBeenCalled();
    expect(wrapper.get('h1').text()).toContain('navbar.buttons.myVocabulary');

    const presetBtn = wrapper.findAll('button').find((b) => b.text().includes('vocabulary.presets.n5.title'));
    expect(presetBtn).toBeDefined();
    await presetBtn?.trigger('click');
    await flushPromises();
    expect(setLevel).toHaveBeenCalledWith('n5');
  });

  test('names the words that come from the reviews, and filters by them', async () => {
    const { words } = await fetchMock();
    fetchMock.mockResolvedValue({ words: [{ ...words[0], source: 'nadeshiko' }], total: 1 });
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('table').text()).toContain('study.title');
    expect(wrapper.text()).not.toContain('nadeshiko');
    fetchMock.mockClear();
    await wrapper.get('[data-testid="vocabulary-source"]').setValue('study.title');
    await flushPromises();
    expect(fetchMock.mock.calls[0]?.[0]).toContain('source=nadeshiko');
    wrapper.unmount();
  });

  test('counts among all the words the ones not reviewed yet, as the list does', async () => {
    overview.value = makeOverview({ counts: { ...makeOverview().counts, known: 8, learning: 1, new: 6, ignored: 2 } });
    const wrapper = mountPage();
    await flushPromises();
    const all = wrapper.findAll('button').find((b) => b.text().startsWith('vocabulary.wordsTable.allWords'));
    expect(all?.text()).toBe('vocabulary.wordsTable.allWords17');
    wrapper.unmount();
  });

  test('renders My Words, Word Sets, and Sources tabs with loaded data', async () => {
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.text()).toContain('猫');
    expect(wrapper.text()).toContain('犬');
    expect(wrapper.text()).toContain('vocabulary.wordsTable.partialSuspended');

    // Switch to Word Sets tab
    const setsTab = wrapper.findAll('button').find((b) => b.text().includes('vocabulary.tabs.wordSets'));
    expect(setsTab).toBeTruthy();
    await setsTab!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('JLPT N5');
    expect(wrapper.text()).toContain('JLPT N4');

    // Switch to Sources tab
    const sourcesTab = wrapper.findAll('button').find((b) => b.text().includes('vocabulary.tabs.sources'));
    expect(sourcesTab).toBeTruthy();
    await sourcesTab!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Anki');
    // Its words come without cards; the decks themselves are reviewed in Review.
    expect(wrapper.text()).toContain('vocabulary.tiles.ankiDesc');
    await wrapper.get('[data-testid="sources-anki-review"]').trigger('click');
    expect(newDeck.value).toEqual({ way: 'anki' });
    expect(wrapper.find('[data-testid="words-only"]').exists()).toBe(false);

    // Open each import tile drawer to exercise source forms
    for (const label of [
      'Anki',
      'JPDB',
      'WaniKani',
      'Jiten',
      'vocabulary.sources.frequency',
      'vocabulary.sources.text',
    ]) {
      const tile = wrapper.findAll('button').find((b) => b.text().includes(label));
      if (tile) {
        await tile.trigger('click');
        await flushPromises();
      }
    }
  });

  test('opens export, add-words, and review-queue flows and switches word filters', async () => {
    const wrapper = mountPage();
    await flushPromises();

    // Filter tabs: known, studying, ignored, leeches, needsReview
    for (const key of [
      'vocabulary.counts.known',
      'vocabulary.counts.studying',
      'vocabulary.counts.ignored',
      'vocabulary.wordsTable.leeches',
      'vocabulary.wordsTable.needsReview',
    ]) {
      const btn = wrapper.findAll('button').find((b) => b.text().includes(key));
      if (btn) {
        await btn.trigger('click');
        await flushPromises();
      }
    }

    // Open Export modal
    const exportBtn = wrapper.findAll('button').find((b) => b.text().includes('vocabulary.header.export'));
    expect(exportBtn).toBeTruthy();
    await exportBtn!.trigger('click');
    await flushPromises();

    // Open Add Words modal
    const addBtn = wrapper.findAll('button').find((b) => b.text().includes('vocabulary.header.addWords'));
    expect(addBtn).toBeTruthy();
    await addBtn!.trigger('click');
    await flushPromises();
  });
});

describe('the list of words', () => {
  const button = (page: ReturnType<typeof mountPage>, text: string) =>
    page.findAll('button').find((one) => one.text() === text);
  const lists = () => fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.includes('/words?'));

  test('says how each word stands, and its menu does what the reader chooses', async () => {
    const page = mountPage();
    await flushPromises();
    const [cat, dog] = page.findAll('tbody tr');
    expect(cat?.get('[data-testid="word-state-button"]').text()).toContain('vocabulary.wordState.mastered');
    expect(dog?.get('[data-testid="word-state-button"]').text()).toBe('vocabulary.wordState.learningJLPT N5');
    await dog?.get('[data-testid="word-menu-stop"]').trigger('click');
    expect(choose).toHaveBeenCalledWith(
      'stop',
      expect.objectContaining({ wordId: 1002, headword: '犬', reading: 'いぬ' }),
      expect.objectContaining({ manual: true }),
      'vocabulary-browse',
    );
    page.unmount();
  });

  test('does not say that there are none until they come', async () => {
    const theirs = overview.value;
    overview.value = null;
    let arrive = () => {};
    loadOverview.mockReturnValueOnce(
      new Promise((done) => {
        arrive = () => {
          overview.value = theirs;
          done(theirs);
        };
      }),
    );
    const page = mountPage();
    await flushPromises();
    expect(page.findAll('nav button')).toHaveLength(4);
    expect(page.find('tbody[role="status"]').exists()).toBe(true);
    expect(page.text()).not.toContain('vocabulary.browse.empty');
    arrive();
    await flushPromises();
    expect(page.find('tbody[role="status"]').exists()).toBe(false);
    expect(page.findAll('[data-testid="word-state-button"]')).toHaveLength(2);
    page.unmount();
  });

  test('is read again when a word changed, also from elsewhere on the page', async () => {
    const page = mountPage();
    await flushPromises();
    expect(lists()).toHaveLength(1);
    wordChanges.value++;
    await flushPromises();
    expect(lists()).toHaveLength(2);
    page.unmount();
  });

  test('filters by unified states, and says of many words at once that they are not known', async () => {
    markWordsBulk.mockResolvedValueOnce(true);
    const page = mountPage();
    await flushPromises();
    await button(page, 'vocabulary.counts.learning30')?.trigger('click');
    await flushPromises();
    expect(lists().at(-1)).toContain('state=learning');
    await page.get('tbody input[type="checkbox"]').setValue(true);
    await button(page, 'vocabulary.wordsTable.notKnown')?.trigger('click');
    await flushPromises();
    expect(markWordsBulk).toHaveBeenCalledWith([1001], 'unknown', 'vocabulary-bulk');
    expect(button(page, 'vocabulary.wordsTable.notKnown')).toBeUndefined();
    page.unmount();
  });

  test('a word found by its name has the same menu as in the list, and says where it is studied', async () => {
    route.query = { add: '1' };
    const found = { wordId: 3, headword: '旅', reading: 'たび', gloss: 'trip', rank: 900, state: 'unknown' };
    const studied = { wordId: 4, headword: '気持ち', reading: 'きもち', gloss: 'feeling', rank: 300, state: 'unknown' };
    serverStates = { 4: { state: 'learning', manual: false, app: 'anki' } };
    const page = mountPage();
    await flushPromises();
    fetchMock.mockResolvedValue({ words: [found, studied] });
    await page.get('input[placeholder="vocabulary.wordSearch.placeholder"]').setValue('旅');
    await page.get('form').trigger('submit');
    await flushPromises();
    expect(loadWordStates).toHaveBeenCalledWith([3, 4]);
    const [first, second] = page.findAll('[data-testid="word-search-state"]');
    expect(first?.get('[data-testid="word-state-button"]').text()).toContain('vocabulary.wordState.unknown');
    expect(second?.get('[data-testid="word-state-button"]').text()).toContain('vocabulary.wordState.learning');
    await first?.get('[data-testid="word-menu-study"]').trigger('click');
    expect(choose).toHaveBeenCalledWith(
      'study',
      expect.objectContaining({ wordId: 3, headword: '旅', reading: 'たび' }),
      expect.objectContaining({ state: 'unknown' }),
      'vocabulary-search',
    );
    page.unmount();
  });

  test('the words of a Word Set say how they stand and where they are studied, with the same menu', async () => {
    serverStates = { 7: { state: 'learning', manual: false, card: '7:せんぱい:reading', deck: 'My deck', dueIn: 1 } };
    const page = mountPage();
    await flushPromises();
    await page
      .findAll('button')
      .find((b) => b.text().includes('vocabulary.tabs.wordSets'))!
      .trigger('click');
    await flushPromises();
    fetchMock.mockResolvedValue({
      total: 2,
      words: [
        { wordId: 6, headword: '約束', reading: 'やくそく', gloss: 'promise', rank: 800, jlpt: 'N4', state: 'known' },
        { wordId: 7, headword: '先輩', reading: 'せんぱい', gloss: 'senior', rank: 900, jlpt: 'N4', state: 'unknown' },
      ],
    });
    await page
      .findAll('tbody tr')
      .find((row) => row.text().includes('JLPT N4'))!
      .trigger('click');
    await flushPromises();
    expect(loadWordStates).toHaveBeenCalledWith([6, 7]);
    const [kept, studying] = page.findAll('[data-testid="word-set-state"]');
    expect(kept?.get('[data-testid="word-state-button"]').text()).toContain('vocabulary.wordState.mastered');
    expect(studying?.get('[data-testid="word-state-button"]').text()).toBe('vocabulary.wordState.learningJLPT N5');
    await studying?.get('[data-testid="word-menu-know"]').trigger('click');
    expect(choose).toHaveBeenCalledWith(
      'know',
      expect.objectContaining({ wordId: 7, headword: '先輩' }),
      expect.objectContaining({ card: '7:せんぱい:reading' }),
      'word-set-inspector',
    );
    page.unmount();
  });
});

test.each(['learning', 'new', 'studying', 'mature', 'mastered', 'young', 'suspended'])(
  'opens the search and the words %s in the first request',
  async (state) => {
    route.query = { q: '鼓動', state };
    const page = mountPage();
    await flushPromises();
    const params = new URL(fetchMock.mock.calls[0]![0], 'https://example.org').searchParams;
    expect(params.get('q')).toBe('鼓動');
    expect(params.get('state')).toBe(state);
    page.unmount();
  },
);

test('opens the add words dialog from Studio and consumes the action', async () => {
  route.query = { add: '1' };
  const page = mountPage();
  await flushPromises();
  expect(page.text()).toContain('vocabulary.addModal.title');
  expect(replace).toHaveBeenCalledWith({ query: { add: undefined }, hash: '' });
  page.unmount();
});

test('an explicit export suggestion previews the matching profile and waits for confirmation', async () => {
  route.query = { from: 'anki_export_nudge', tab: 'sources' };
  const target = '/es/media/frieren/sentences?episode=4&sort=asc';
  requested.value = target;
  importFromAnkiConnect.mockResolvedValueOnce({ matched: 120, unmatched: 0, ambiguous: 0 });
  overview.value = makeOverview({ ankiConfig: null });
  loadOverview.mockResolvedValue(overview.value);
  const responses: Record<string, unknown> = {
    deckNames: ['Other', 'Mining'],
    modelNames: ['Lapis'],
    getDeckStats: {},
    modelFieldNames: ['Expression', 'Term', 'Reading', 'Kana'],
    findCards: [1],
    cardsInfo: [],
  };
  const fetchAnki = vi.fn(async (_url: string, { body }: { body: string }) => ({
    json: async () => ({ result: responses[JSON.parse(body).action], error: null }),
  }));
  const original = globalThis.fetch;
  globalThis.fetch = fetchAnki as unknown as typeof fetch;
  try {
    const wrapper = mountPage();
    await flushPromises();
    expect(fetchAnki.mock.calls[0]?.[0]).toBe('http://localhost:8877');
    expect(importFromAnkiConnect).not.toHaveBeenCalled();
    expect(requested.value).toBe('');
    const sync = wrapper.findAll('button').find((b) => b.text().includes('vocabulary.imports.syncAnki'));
    await sync?.trigger('click');
    expect(importFromAnkiConnect).toHaveBeenCalledWith(
      expect.objectContaining({
        decksQuery: expect.stringContaining('deck:"Mining" note:"Lapis"'),
        wordField: 'Term',
        readingField: 'Kana',
      }),
    );
    await flushPromises();
    expect(navigateTo).not.toHaveBeenCalled();
    expect(setComprehensionFilter).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="try-imported-vocabulary"]').trigger('click');
    expect(setComprehensionFilter).toHaveBeenCalledWith(1, 'exact');
    expect(navigateTo).toHaveBeenCalledWith(target);
    wrapper.unmount();
  } finally {
    globalThis.fetch = original;
  }
});

test.each([
  ['/es/media?category=anime&page=2', 'catalog'],
  ['/ja/media/frieren?sort=shortest#study-plan', 'media'],
  ['/pt-BR/media/frieren/episodes/7?sort=frequency#study-plan', 'episode'],
])('returns to %s only on request, without using a search', async (back, source) => {
  route.query = { from: 'media' };
  historyState.back = back;
  titleContext.value = { path: back, title: 'Sousou no Frieren' };
  hasProfile.value = false;
  setLevel.mockImplementationOnce(async () => {
    hasProfile.value = true;
    return true;
  });
  const wrapper = mountPage();
  await flushPromises();
  const preset = wrapper.findAll('button').find((b) => b.text().includes('vocabulary.presets.n5.title'));
  expect(preset).toBeDefined();
  await preset?.trigger('click');
  await flushPromises();
  expect(navigateTo).not.toHaveBeenCalled();
  const action = wrapper.get('[data-testid="return-to-media"]');
  expect(action.text()).toContain('featureNudge.importResult.' + source);
  if (source !== 'catalog') expect(action.text()).toContain('Sousou no Frieren');
  expect(titleContext.value).toBeNull();
  expect(wrapper.find('[data-testid="try-imported-vocabulary"]').exists()).toBe(false);
  await action.trigger('click');
  expect(navigateTo).toHaveBeenCalledWith(back);
  expect(setComprehensionFilter).not.toHaveBeenCalled();
  wrapper.unmount();
});

test.each([0, 124])('episode setup with %i matched Anki words never starts an i+1 search', async (matched) => {
  route.query = { from: 'media' };
  historyState.back = '/es/media/frieren/episodes/7#study-plan';
  titleContext.value = { path: '/es/media/unrelated', title: 'Unrelated' };
  hasProfile.value = false;
  importFromAnkiConnect.mockImplementationOnce(async () => {
    hasProfile.value = matched > 0;
    return { matched, unmatched: 0, ambiguous: 0 };
  });
  const original = globalThis.fetch;
  const replies: Record<string, unknown> = {
    deckNames: ['Mining'],
    modelNames: ['Lapis'],
    getDeckStats: {},
    findCards: [1],
    cardsInfo: [],
  };
  globalThis.fetch = vi.fn(async (_url, init) => ({
    json: async () => ({ result: replies[JSON.parse(init.body).action], error: null }),
  })) as unknown as typeof fetch;
  const wrapper = mountPage();
  try {
    await flushPromises();
    const click = async (key: string) => {
      const button = wrapper.findAll('button').find((b) => b.text().includes(key));
      expect(button).toBeDefined();
      await button?.trigger('click');
      await flushPromises();
    };
    await click('vocabulary.onboarding.connectAnki');
    await click('vocabulary.imports.syncAnki');
    expect(importFromAnkiConnect).toHaveBeenCalledWith(expect.objectContaining({ discoverySource: 'episode' }));
    expect(wrapper.find('[data-testid="try-imported-vocabulary"]').exists()).toBe(false);
    const action = wrapper.find('[data-testid="return-to-media"]');
    expect(action.exists()).toBe(matched > 0);
    expect(navigateTo).not.toHaveBeenCalled();
    if (matched) {
      expect(action.text()).toContain('frieren');
      expect(action.text()).not.toContain('Unrelated');
      await action.trigger('click');
      expect(navigateTo).toHaveBeenCalledWith(historyState.back);
    }
    expect(setComprehensionFilter).not.toHaveBeenCalled();
  } finally {
    wrapper.unmount();
    globalThis.fetch = original;
  }
});

describe("an app that keeps the reader's reviews", () => {
  const REVIEWS = 'vocabulary.imports.bringReviews';
  const file = (name: string) => new File(['{}'], name);

  beforeEach(() => {
    hasProfile.value = false;
    overview.value = makeOverview({ sources: [] });
    loadOverview.mockResolvedValue(overview.value);
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no Anki here'));
  });
  afterEach(() => vi.mocked(globalThis.fetch).mockRestore());

  async function open(label: string) {
    const page = mountPage();
    await flushPromises();
    await page
      .findAll('button')
      .find((button) => button.text().includes(label))
      ?.trigger('click');
    return page;
  }

  test('Anki on the welcome screen opens the chooser before contacting Anki', async () => {
    await open('vocabulary.onboarding.connectAnki');
    expect(newDeck.value).toEqual({ way: 'anki' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  test('the words option opens the Anki picker on arrival and consumes the hash', async () => {
    route.query = { tab: 'sources' };
    route.hash = '#anki-words';
    const page = mountPage();
    await flushPromises();
    expect(page.get('[data-testid="words-only"]').text()).toContain('vocabulary.imports.wordsOnly');
    expect(replace).toHaveBeenCalledWith({ query: { tab: 'sources' }, hash: '' });
    expect(importFromAnkiConnect).not.toHaveBeenCalled();
  });

  test.each([
    ['jpdb', 'JPDB'],
    ['jiten', 'Jiten JSON'],
  ])('says before importing from %s that the reviews stay, and leads to where they come in', async (app, label) => {
    const page = await open(label);
    const said = page.get('[data-testid="words-only"]');
    expect(said.text()).toContain('vocabulary.imports.wordsOnly');
    const link = said.get('a');
    expect(link.text()).toBe(REVIEWS);
    expect(link.attributes('href')).toBe(`/srs/import?from=${app}`);
    page.unmount();
  });

  test('says nothing of it for the others', async () => {
    const page = await open('WaniKani');
    expect(page.text()).toContain('vocabulary.imports.wanikaniDesc');
    expect(page.find('[data-testid="words-only"]').exists()).toBe(false);
    page.unmount();
  });

  test.each([
    [40, true],
    [0, false],
  ])('offers them once it ends with %i words', async (matched, offered) => {
    importJitenFile.mockImplementation(async () => {
      hasProfile.value = matched > 0;
      return { matched };
    });
    const page = await open('Jiten JSON');
    const input = page.get('input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [file('jiten.json')] });
    await input.trigger('change');
    await flushPromises();
    const action = page.find('[data-testid="bring-reviews"]');
    expect(action.exists()).toBe(offered);
    if (offered) expect(action.attributes('href')).toBe('/srs/import?from=jiten');
    page.unmount();
  });
});

describe('personalize a search', () => {
  beforeEach(() => {
    route.query = { from: 'smart_search' };
    historyState.back = '/es/search/%E4%BB%8A%E6%97%A5?media=abc&episode=3&sort=asc';
    hasProfile.value = false;
    overview.value = makeOverview({ ankiConfig: null, sources: [], frequencyBootstrapRank: null });
    loadOverview.mockResolvedValue(overview.value);
  });

  test('chooses a level without starting an import or spending a search', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-testid="search-personalization"]').text()).toContain('今日');
    expect(wrapper.find('[data-testid="setup-level"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="setup-import"]').exists()).toBe(true);
    expect(importFromAnkiConnect).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="setup-level"]').trigger('click');
    const target = historyState.back;
    historyState.back = '/unrelated';
    // A search has nothing to go by for somebody who starts from nothing.
    expect(wrapper.find('[data-testid="setup-zero"]').exists()).toBe(false);
    setLevel.mockImplementationOnce(async () => {
      overview.value.frequencyBootstrapRank = 800;
      hasProfile.value = true;
      return true;
    });
    await wrapper.get('[data-testid="setup-n5"]').trigger('click');
    await flushPromises();
    expect(setLevel).toHaveBeenCalledWith('n5');
    expect(navigateTo).not.toHaveBeenCalled();
    expect(setComprehensionFilter).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="try-search-setup"]').trigger('click');
    expect(setComprehensionFilter).toHaveBeenCalledWith(1, 'exact');
    expect(navigateTo).toHaveBeenCalledWith(target);
    wrapper.unmount();
  });

  test('stays on the picker if saving the level failed', async () => {
    setLevel.mockResolvedValueOnce(false);
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-testid="setup-level"]').trigger('click');
    await wrapper.get('[data-testid="setup-n5"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="setup-n5"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="try-search-setup"]').exists()).toBe(false);
    wrapper.unmount();
  });

  test.each([0, 8])('imports a list and respects the remaining quota (%i)', async (remaining) => {
    overview.value.quota = { remaining };
    historyState.back = '/ja/media/frieren/sentences?episode=7';
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-testid="setup-import"]').trigger('click');
    for (const key of ['anki', 'jpdb', 'wanikani', 'jiten', 'text']) {
      expect(wrapper.find(`[data-testid="setup-source-${key}"]`).exists()).toBe(true);
    }
    expect(importFromAnkiConnect).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="setup-source-text"]').trigger('click');
    await wrapper.get('textarea').setValue('猫');
    importTextList.mockImplementationOnce(async () => {
      hasProfile.value = true;
      return { matched: 1, ambiguous: 0, unmatched: 0 };
    });
    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('vocabulary.imports.importTextButton'))
      ?.trigger('click');
    await flushPromises();
    expect(navigateTo).not.toHaveBeenCalled();
    const action = wrapper.get('[data-testid="try-search-setup"]');
    expect(action.classes().includes('nd-btn-accent')).toBe(remaining > 0);
    expect(wrapper.find('header .nd-btn-accent').exists()).toBe(remaining === 0);
    await action.trigger('click');
    expect(navigateTo).toHaveBeenCalledWith(historyState.back);
    expect(setComprehensionFilter).toHaveBeenCalledTimes(remaining ? 1 : 0);
    wrapper.unmount();
  });
});

test.each([
  ['anki', 'vocabulary.confirmReset'],
  ['nadeshiko', 'vocabulary.confirmReset vocabulary.reset.studyStays'],
])('deleting everything with words from %s says what goes, and shows what is left', async (source, warning) => {
  overview.value = makeOverview({ sources: [{ source, count: 4, updatedAt: '2026-12-05T00:00:00Z' }] });
  route.query = { tab: 'sources' };
  const wrapper = mountPage();
  await flushPromises();
  await wrapper
    .findAll('button')
    .find((b) => b.text().includes('vocabulary.reset.button'))!
    .trigger('click');
  const dialog = wrapper.findComponent({ name: 'CommonConfirmModal' });
  expect(dialog.props('description') ?? dialog.attributes('description')).toBe(warning);

  fetchMock.mockClear();
  dialog.vm.$emit('confirm');
  await flushPromises();
  expect(resetAll).toHaveBeenCalled();
  expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([expect.stringMatching(/words\?.*offset=0/)]);
  wrapper.unmount();
});

describe('with Anki closed, and our add-on in it', () => {
  const link = ankiLink();
  let page: ReturnType<typeof mountPage>;
  const button = (text: string) => page.findAll('button').find((one) => one.text().includes(text));

  beforeEach(async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no Anki here'));
    addon.newest.value = link;
    addon.names.value = link.collection;
    addon.isLinked.value = true;
    const { ankiConfig, ...rest } = makeOverview();
    overview.value = {
      ...rest,
      ankiConfig: { ...ankiConfig, decks_query: 'deck:"Mining" -is:new', reading_field: null },
    };
    page = mountPage();
    await flushPromises();
  });
  afterEach(() => {
    page.unmount();
    vi.restoreAllMocks();
  });
  const openWindow = async () => {
    await button('vocabulary.tabs.sources')?.trigger('click');
    await page
      .findAll('tr.is-clickable')
      .find((row) => row.text().includes('Anki'))
      ?.trigger('click');
    expect(newDeck.value).toEqual({ way: 'anki' });
    expect(page.find('[data-testid="anki-cards-deck"]').exists()).toBe(false);
    route.hash = '#anki-words';
    await flushPromises();
  };

  test('its decks are chosen from the names that it told, as they were the last time', async () => {
    overview.value = {
      ...overview.value,
      sources: [],
      ankiConfig: { ...overview.value.ankiConfig, last_refresh_at: null },
    };
    await openWindow();
    // Chosen, but it has not been back for them.
    expect(page.find('tr.is-clickable').text()).toContain('ankiAddon.never');
    expect(page.text()).toContain('ankiAddon.vocabulary.about');
    const [, mining] = page.findAll<HTMLInputElement>('[data-testid="anki-cards-deck"]');
    expect(mining?.element.checked).toBe(true);
    // Their field is not in these types any more, so it is guessed again.
    expect(page.find<HTMLSelectElement>('[data-testid="anki-cards-word"]').element.value).toBe('Expression');

    await button('ankiAddon.vocabulary.save')?.trigger('click');
    await flushPromises();
    expect(addon.setWords).toHaveBeenCalledExactlyOnceWith({
      decksQuery: 'deck:"Mining" -is:new',
      wordField: 'Expression',
      readingField: null,
      matureIntervalDays: 21,
    });
    expect(importFromAnkiConnect).not.toHaveBeenCalled();
    expect(page.text()).toContain('ankiAddon.vocabulary.saved');
  });

  test('syncing now is asked for in Anki itself', async () => {
    await button('vocabulary.tabs.sources')?.trigger('click');
    await button('vocabulary.sourcesTable.syncNow')?.trigger('click');
    await flushPromises();
    expect(page.text()).toContain('ankiAddon.vocabulary.sync');
    expect(importFromAnkiConnect).not.toHaveBeenCalled();
  });
});

describe('which way the reader came in', () => {
  const opened = () => capture.mock.calls.filter(([event]) => event === 'vocabulary_opened').map(([, props]) => props);
  const viaLeft = () => replace.mock.calls.filter(([to]) => 'via' in (to?.query ?? {})).map(([to]) => to);

  test('is said once, and the way leaves the address so a shared link does not say it again', async () => {
    route.query = { via: 'profile', tab: 'sources' };
    mountPage();
    await flushPromises();
    expect(opened()).toEqual([{ via: 'profile', from: null }]);
    expect(viaLeft()).toEqual([{ query: { tab: 'sources', via: undefined }, hash: '' }]);
  });

  test('keeps what the search said of itself', async () => {
    route.query = { from: 'smart_search', via: 'search' };
    mountPage();
    await flushPromises();
    expect(opened()).toEqual([{ via: 'search', from: 'smart_search' }]);
  });

  test.each([
    [{}, '/es/srs', 'link'],
    [{}, null, 'direct'],
    [{ via: 'somewhere' }, null, 'direct'],
  ])('without a known way, says whether they came from this site (%j, %s)', async (query, back, via) => {
    route.query = query;
    historyState.back = back;
    mountPage();
    await flushPromises();
    expect(opened()).toEqual([{ via, from: null }]);
  });
});

describe('what they say that they know', () => {
  const button = (page: VueWrapper, text: string) => page.findAll('button').find((b) => b.text().includes(text));
  const openLevels = async () => {
    route.query = { tab: 'sources' };
    const page = mountPage();
    await flushPromises();
    const row = page.findAll('tr').find((one) => one.text().includes('vocabulary.options.frequencyTitle'));
    await row!.findAll('button').at(-1)!.trigger('click');
    await flushPromises();
    return page;
  };
  const jlpt = (state: Record<string, string | null>) =>
    Object.entries(state).map(([name, subscriptionState], i) => ({
      id: i + 1,
      slug: `jlpt-${name}`,
      name: name.toUpperCase(),
      wordCount: 1,
      subscriptionState,
      learning: false,
    }));

  test('starting from nothing is an answer, and is not asked again', async () => {
    hasProfile.value = false;
    overview.value = makeOverview({ frequencyBootstrapRank: null, sources: [], ankiConfig: null });
    wordSets.value = jlpt({ n5: null, n4: null });
    const page = mountPage();
    await flushPromises();
    setLevel.mockImplementationOnce(async () => {
      overview.value = { ...overview.value, frequencyBootstrapRank: 0 };
      return true;
    });
    await page.get('[data-testid="level-zero"]').trigger('click');
    await flushPromises();
    expect(setLevel).toHaveBeenCalledWith('zero');
    expect(page.find('[data-testid="level-zero"]').exists()).toBe(false);
    expect(page.text()).toContain('vocabulary.presets.zeroApplied');

    page.unmount();
    const again = mountPage();
    await flushPromises();
    expect(again.text()).not.toContain('vocabulary.onboarding.subtitle');
    expect(again.find('table').exists()).toBe(true);
  });

  test('a lower level says which lists go, and changes nothing until they agree', async () => {
    wordSets.value = jlpt({ n5: 'known', n4: 'known', n3: 'known', n2: 'ignored', n1: null });
    const page = await openLevels();
    await page.get('[data-testid="level-n5"]').trigger('click');
    await flushPromises();
    const dialog = page.findComponent({ name: 'CommonConfirmModal' });
    expect(dialog.attributes('description')).toBe('vocabulary.presets.lowerDescN4 and N3');
    expect(setLevel).not.toHaveBeenCalled();
    dialog.vm.$emit('confirm');
    await flushPromises();
    expect(setLevel).toHaveBeenCalledWith('n5');
  });

  test('a higher level takes nothing away, so it is not asked', async () => {
    wordSets.value = jlpt({ n5: 'known', n4: null, n3: null, n2: null, n1: 'known' });
    const page = await openLevels();
    await page.get('[data-testid="level-n2"]').trigger('click');
    await flushPromises();
    expect(setLevel).toHaveBeenCalledWith('n2');
  });

  test.each([
    ['anki', true],
    ['nadeshiko', false],
  ])('with words from %s, the common words are offered: %s', async (source, offered) => {
    overview.value = makeOverview({
      frequencyBootstrapRank: null,
      commonWords: { known: 7, total: 2000 },
      sources: [{ source, count: 7, updatedAt: '2026-12-05T00:00:00Z' }],
    });
    const page = mountPage();
    await flushPromises();
    expect(page.find('[data-testid="common-words-hint"]').exists()).toBe(offered);
    if (!offered) return;
    await button(page, 'vocabulary.commonWords.button')!.trigger('click');
    await flushPromises();
    expect(setBootstrapRank).toHaveBeenLastCalledWith(2000);
    await page.get('[data-testid="vocabulary-undo"]').trigger('click');
    await flushPromises();
    expect(setBootstrapRank).toHaveBeenLastCalledWith(null);
    expect(page.find('[data-testid="vocabulary-undo"]').exists()).toBe(false);
  });

  test.each([
    ['somebody with a level', 800, false, 'JLPT N5, Expressions, and Loanwords'],
    ['somebody whose deck teaches N5', 800, true, 'Expressions and Loanwords'],
    ['somebody who starts from nothing', 0, false, 'Loanwords'],
  ])('to %s, only sets that they are likely to know are recommended', async (_, rank, learning, names) => {
    route.query = { tab: 'sets' };
    overview.value = makeOverview({ frequencyBootstrapRank: rank });
    const set = { wordCount: 1, subscriptionState: null };
    wordSets.value = [
      { ...set, id: 1, slug: 'jlpt-n5', name: 'JLPT N5', learning },
      { ...set, id: 2, slug: 'expressions', name: 'Expressions', learning: false },
      { ...set, id: 3, slug: 'english-loanwords', name: 'Loanwords', learning: false },
    ];
    const page = mountPage();
    await flushPromises();
    expect(page.text()).toContain(`vocabulary.recommendedSets.desc${names}vocabulary`);
  });

  test('lists each deleted deck with kept words in Sources and forgets one after confirmation', async () => {
    route.query = { tab: 'sources' };
    forgetDeletedDeck.mockResolvedValue(true);
    overview.value = makeOverview({
      deletedDecks: [
        { id: 12, name: 'Core 2k', words: 420, removedAt: '2026-12-01T00:00:00Z' },
        { id: 15, name: 'Anime Deck', words: 85, removedAt: '2026-12-02T00:00:00Z' },
      ],
    });
    const page = mountPage();
    await flushPromises();

    const section = page.get('[data-testid="vocabulary-deleted-decks"]');
    expect(section.text()).toContain('Core 2k');
    expect(section.text()).toContain('Anime Deck');

    await page.get('[data-testid="forget-deleted-deck-12"]').trigger('click');
    await flushPromises();
    const modal = page.findComponent({ name: 'CommonConfirmModal' });
    expect(modal.props('title') ?? modal.attributes('title')).toBe('vocabulary.deletedDecks.confirmTitle');
    modal.vm.$emit('confirm');
    await flushPromises();
    expect(forgetDeletedDeck).toHaveBeenCalledWith(12);
  });
});
