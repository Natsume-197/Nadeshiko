// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils';
import { describe, test, expect, beforeEach, vi } from 'vitest';
import { ref } from 'vue';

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
const route = { query: {} as Record<string, string>, hash: '' };
const replace = vi.fn();
vi.stubGlobal('useRoute', () => route);
const historyState = { back: '' };
vi.stubGlobal('useRouter', () => ({ replace, options: { history: { state: historyState } } }));
const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
vi.stubGlobal('useI18n', () => ({ t: (k: string, values?: { title?: string }) => k + (values?.title ?? '') }));
vi.stubGlobal('useFormat', () => ({ formatNumber: (n: number) => String(n) }));
vi.stubGlobal('useLocalePath', () => (p: string) => p);
vi.stubGlobal('usePostHog', () => ({ capture: vi.fn() }));
vi.stubGlobal('definePageMeta', vi.fn());
vi.stubGlobal('useSeoMeta', vi.fn());

const overview = ref<any>(null);
const wordSets = ref<any[]>([]);
const unmatched = ref<any[]>([]);
const loading = ref(false);
const working = ref(false);
const ankiProgress = ref<any>(null);
const hasProfile = ref(false);

const loadOverview = vi.fn();
const loadWordSets = vi.fn();
const loadUnmatched = vi.fn();
const setBootstrapRank = vi.fn();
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
    subscribeWordSet,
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

function mountPage() {
  return mount(VocabularyPage, {
    global: {
      mocks: { $t: (k: string) => k },
      stubs: {
        UiCallout: { template: '<div><slot /></div>' },
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        CommonBaseModal: { props: ['open'], template: '<div v-if="open"><slot /></div>' },
        CommonConfirmModal: true,
        SearchDropdownContainer: { template: '<div><slot /><slot name="content" /></div>' },
        SearchDropdownMainButton: { template: '<button type="button"><slot /></button>' },
      },
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  route.query = {};
  historyState.back = '';
  loading.value = false;
  working.value = false;
  ankiProgress.value = null;
  hasProfile.value = true;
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
    expect(wrapper.text()).toContain('accountSettings.tabs.vocabulary');

    const presetBtn = wrapper.findAll('button').find((b) => b.text().includes('vocabulary.presets.n5.title'));
    expect(presetBtn).toBeDefined();
    await presetBtn?.trigger('click');
    await flushPromises();
    expect(setBootstrapRank).toHaveBeenCalledWith(800);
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

    // Filter tabs: known, learning, ignored, leeches, needsReview
    for (const key of [
      'vocabulary.counts.known',
      'vocabulary.counts.learning',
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

test('opens the Studio vocabulary search and state in the first request', async () => {
  route.query = { q: '鼓動', state: 'learning' };
  const page = mountPage();
  await flushPromises();
  const params = new URL(fetchMock.mock.calls[0]![0], 'https://example.org').searchParams;
  expect(params.get('q')).toBe('鼓動');
  expect(params.get('state')).toBe('learning');
  page.unmount();
});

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
  setBootstrapRank.mockImplementationOnce(async () => {
    hasProfile.value = true;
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
    setBootstrapRank.mockImplementationOnce(async () => {
      overview.value.frequencyBootstrapRank = 800;
      hasProfile.value = true;
    });
    await wrapper.get('[data-testid="setup-n5"]').trigger('click');
    await flushPromises();
    expect(setBootstrapRank).toHaveBeenCalledWith(800);
    expect(navigateTo).not.toHaveBeenCalled();
    expect(setComprehensionFilter).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="try-search-setup"]').trigger('click');
    expect(setComprehensionFilter).toHaveBeenCalledWith(1, 'exact');
    expect(navigateTo).toHaveBeenCalledWith(target);
    wrapper.unmount();
  });

  test('stays on the picker if saving the level failed', async () => {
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
