// @vitest-environment happy-dom
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { ref } from 'vue';

const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({
  handleApiError: (...a: unknown[]) => handleApiError(...a),
  apiErrorFields: () => null,
}));

const isLoggedIn = ref(true);
vi.mock('~/stores/auth', () => ({
  userStore: () => ({
    get isLoggedIn() {
      return isLoggedIn.value;
    },
  }),
}));

const stateStore = new Map<string, ReturnType<typeof ref>>();
vi.stubGlobal('useState', <T>(key: string, init?: () => T) => {
  if (!stateStore.has(key)) {
    stateStore.set(key, ref(init ? init() : undefined));
  }
  return stateStore.get(key)!;
});

const posthogCapture = vi.fn();
const afterVocabImport = vi.fn();
vi.stubGlobal('usePostHog', () => ({ capture: posthogCapture }));
vi.stubGlobal('useFeatureNudges', () => ({ afterVocabImport }));

const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);

import { setPageLeavingForTest } from '~/utils/pageLeave';
import { changesDone, hasChangedSince } from '~/utils/studyChanges';
import { hasVocabularyProfile, useVocabulary, type VocabularyOverview } from './useVocabulary';

function makeOverview(overrides: Partial<VocabularyOverview> = {}): VocabularyOverview {
  return {
    enabled: true,
    revision: 1,
    frequencyBootstrapRank: null,
    counts: { known: 100, learning: 10, ignored: 5, manualMarks: 2, activeWordSets: 1 },
    sources: [],
    ankiConfig: null,
    unmatchedByReason: {},
    access: { unlimited: false },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  stateStore.clear();
  isLoggedIn.value = true;
  localStorage.clear();
  afterVocabImport.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.stubGlobal('useState', <T>(key: string, init?: () => T) => {
    if (!stateStore.has(key)) {
      stateStore.set(key, ref(init ? init() : undefined));
    }
    return stateStore.get(key)!;
  });
  vi.stubGlobal('usePostHog', () => ({ capture: posthogCapture }));
  vi.stubGlobal('useFeatureNudges', () => ({ afterVocabImport }));
  vi.stubGlobal('$fetch', fetchMock);
});

describe('useVocabulary', () => {
  test('the study area has what they change here from the moment it is sent', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const vocab = useVocabulary();
    fetchMock.mockResolvedValue(makeOverview());
    for (const change of [
      () => vocab.setBootstrapRank(500),
      () => vocab.subscribeWordSet(1, 'known'),
      () => vocab.saveAlias('食べ', 1),
      () => vocab.clearSource('jpdb'),
      () => vocab.resetAll(),
    ]) {
      vi.setSystemTime(Date.now() + 1_000);
      const before = Date.now() - 1;
      expect(hasChangedSince(before)).toBe(false);
      void change();
      expect(hasChangedSince(before)).toBe(true);
      await changesDone();
    }
    vi.useRealTimers();
  });

  test('the study area reads its numbers again when what they know has changed', async () => {
    const vocab = useVocabulary();
    const before = Date.now() - 1;
    for (const [revision, isChanged] of [
      [7, false],
      [7, false],
      [8, true],
    ] as const) {
      fetchMock.mockResolvedValueOnce(makeOverview({ revision }));
      await vocab.loadOverview(true);
      expect(hasChangedSince(before)).toBe(isChanged);
    }
  });

  test('a late initial lookup keeps a mark saved in the meantime', async () => {
    const vocab = useVocabulary();
    let finish!: (value: unknown) => void;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const pending = vocab.loadWordState(42);
    fetchMock.mockResolvedValueOnce({}).mockResolvedValueOnce(makeOverview());
    await vocab.markWord(42, 'known');
    finish({ states: { 42: { state: 'unknown', manual: false } } });
    await pending;
    expect(vocab.wordStates.value[42]).toEqual({ state: 'mastered', manual: true });
  });

  test('the words of a list are asked about fifty at a time, and a mark saved meanwhile stays', async () => {
    const vocab = useVocabulary();
    const asked: string[] = [];
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => (finish = resolve));
    fetchMock.mockImplementation(async (url: string, options?: { query?: { ids: string } }) => {
      if (!url.includes('/states')) return url.includes('/marks/') ? {} : makeOverview();
      const ids = (options?.query?.ids ?? '').split(',').map(Number);
      asked.push(`${ids[0]}-${ids.at(-1)} (${ids.length})`);
      if (ids[0] === 1) await waiting;
      return {
        states: Object.fromEntries(ids.map((id) => [id, { state: 'learning', manual: false, deck: 'My deck' }])),
      };
    });
    const ids = Array.from({ length: 60 }, (_, i) => i + 1);
    const pending = vocab.loadWordStates([...ids, 3]);
    await vocab.markWord(3, 'known');
    finish();
    await pending;
    expect(asked).toEqual(['1-50 (50)', '51-60 (10)']);
    expect(vocab.wordStates.value[3]).toEqual({ state: 'mastered', manual: true });
    expect(vocab.wordStates.value[60]).toEqual({ state: 'learning', manual: false, deck: 'My deck' });
  });

  test('a list whose words cannot be asked about still shows, and nobody signed in asks nothing', async () => {
    const vocab = useVocabulary();
    fetchMock.mockRejectedValueOnce(new Error('down'));
    await vocab.loadWordStates([1, 2]);
    expect(vocab.wordStates.value).toEqual({});
    expect(handleApiError).toHaveBeenCalledWith('vocabulary.loadWordStates', expect.any(Error), { toastKey: false });
    isLoggedIn.value = false;
    fetchMock.mockClear();
    await vocab.loadWordStates([1]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('a word they know stops coming up as on the server, which says how it stands without the mark', async () => {
    const vocab = useVocabulary();
    const card = '42:たべる:reading';
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/states') ? { states: { 42: { state: 'learning', manual: false, card } } } : makeOverview(),
    );
    await vocab.loadWordState(42);
    expect(await vocab.markWord(42, 'known')).toBe(true);
    expect(vocab.wordStates.value[42]).toEqual({ state: 'mastered', manual: true, card, paused: true });
    expect(vocab.sessionOverrides.value).toEqual({ 42: 'known' });

    fetchMock.mockRejectedValueOnce(new Error('down'));
    expect(await vocab.markWord(42, 'unknown')).toBe(false);
    expect(vocab.wordStates.value[42]).toEqual({ state: 'mastered', manual: true, card, paused: true });
    expect(await vocab.markWord(42, 'unknown')).toBe(true);
    expect(vocab.wordStates.value[42]).toEqual({ state: 'learning', manual: false, card });
    expect(vocab.sessionOverrides.value).toEqual({});
  });

  test('a mark that fails on a word nobody had asked about leaves nothing behind', async () => {
    const vocab = useVocabulary();
    fetchMock.mockRejectedValueOnce(new Error('down'));
    expect(await vocab.markWord(42, 'known')).toBe(false);
    expect([vocab.wordStates.value, vocab.sessionOverrides.value]).toEqual([{}, {}]);
  });

  test('words changed elsewhere are asked again if they are on the page, and the lists read theirs again', async () => {
    const vocab = useVocabulary();
    const asked: string[] = [];
    fetchMock.mockImplementation(async (url: string, options?: { query?: { ids: string } }) => {
      if (!url.includes('/states')) return makeOverview();
      const ids = options?.query?.ids ?? '';
      asked.push(ids);
      return { states: { [ids]: { state: 'learning', manual: false } } };
    });
    await vocab.loadWordState(1);
    vocab.sessionOverrides.value = { 1: 'known', 2: 'ignored', 3: 'known' };
    const before = vocab.wordChanges.value;

    await vocab.refreshWords([1, 2]);
    expect(asked).toEqual(['1', '1']);
    expect(vocab.sessionOverrides.value).toEqual({ 3: 'known' });
    expect(vocab.wordChanges.value).toBe(before + 1);

    // What is said of many at once is asked when each of them is opened.
    await vocab.markWordsBulk([1, 2], 'known');
    expect(vocab.wordStates.value).toEqual({});
    expect(vocab.sessionOverrides.value).toEqual({ 1: 'known', 2: 'known', 3: 'known' });
    expect(vocab.wordChanges.value).toBe(before + 2);
  });

  test('a word card that opens asks again, once for everybody on it, and the newest answer stays', async () => {
    const vocab = useVocabulary();
    const answers: Array<(value: unknown) => void> = [];
    fetchMock.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const states = (card: string) => ({ states: { 42: { state: 'learning', manual: false, card } } });

    const opened = [vocab.loadWordState(42), vocab.loadWordState(42)];
    expect(answers).toHaveLength(1);
    answers[0]?.(states('first'));
    await Promise.all(opened);
    expect(vocab.wordStates.value[42]?.card).toBe('first');

    // Opened again: what is known shows meanwhile, and a slow answer never replaces a later one.
    const slow = vocab.loadWordState(42, true);
    const fast = vocab.loadWordState(42, true);
    expect(vocab.wordStates.value[42]?.card).toBe('first');
    answers[2]?.(states('third'));
    await fast;
    answers[1]?.(states('second'));
    await slow;
    expect(vocab.wordStates.value[42]?.card).toBe('third');
  });

  test('signed out, no word has a state to ask for', async () => {
    isLoggedIn.value = false;
    await useVocabulary().loadWordState(42, true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("keeps a title's server-rendered comprehension instead of asking again after hydration", async () => {
    const vocab = useVocabulary();
    vocab.overview.value = makeOverview({ revision: 7 });
    vocab.seedTitleComprehension('m1', {
      media: { knownWordPct: 81 } as never,
      episodes: { '1': { knownWordPct: 80 } } as never,
      totals: { i0: 3 } as never,
    });

    // The overview page's client watch calls both loaders on hydration.
    await vocab.loadEpisodeComprehension('m1');
    await vocab.loadMediaComprehension(['m1']);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(vocab.episodeComprehension.value.m1).toEqual({ '1': { knownWordPct: 80 } });
    expect(vocab.episodeComprehensionTotals.value.m1).toEqual({ i0: 3 });
    expect(vocab.mediaComprehension.value.m1).toEqual({ knownWordPct: 81 });

    // A new revision still drops the seeded figures and asks again.
    vocab.overview.value = makeOverview({ revision: 8 });
    fetchMock.mockResolvedValueOnce({ episodes: { '1': { knownWordPct: 90 } } });
    await vocab.loadEpisodeComprehension('m1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vocab.episodeComprehension.value.m1).toEqual({ '1': { knownWordPct: 90 } });
  });

  test('seeds nothing without an overview or without figures', () => {
    const vocab = useVocabulary();
    vocab.seedTitleComprehension('m1', { media: { knownWordPct: 1 } as never, episodes: null, totals: null });
    expect(vocab.mediaComprehension.value).toEqual({});
    vocab.overview.value = makeOverview();
    vocab.seedTitleComprehension('m1', { media: null, episodes: null, totals: null });
    expect(vocab.mediaComprehension.value).toEqual({});
    expect(vocab.episodeComprehension.value).toEqual({});
  });

  test('answers every component that asks for the overview while it loads with one request', async () => {
    const ov = makeOverview();
    let finish!: (value: VocabularyOverview) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );

    // The search page, its container and the filter menu each hold their own useVocabulary().
    const pending = [useVocabulary().loadOverview(), useVocabulary().loadOverview(), useVocabulary().loadOverview()];
    finish(ov);

    expect(await Promise.all(pending)).toEqual([ov, ov, ov]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // A forced reload is a new request, not the finished one.
    fetchMock.mockResolvedValueOnce(ov);
    await useVocabulary().loadOverview(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('loads overview, word sets, and unmatched items, and handles logged-out / error states', async () => {
    const vocab = useVocabulary();

    // Logged out clears overview and returns empty lists
    isLoggedIn.value = false;
    expect(await vocab.loadOverview()).toBeNull();
    expect(await vocab.loadWordSets()).toEqual([]);
    expect(await vocab.loadUnmatched()).toEqual([]);

    // Logged in loads overview and caches until forced
    isLoggedIn.value = true;
    const ov = makeOverview();
    fetchMock.mockResolvedValueOnce(ov);
    expect(await vocab.loadOverview()).toEqual(ov);
    expect(vocab.isEnabled.value).toBe(true);
    expect(vocab.hasProfile.value).toBe(true);

    // Cached call does not refetch
    expect(await vocab.loadOverview()).toEqual(ov);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Load word sets and unmatched
    fetchMock.mockResolvedValueOnce({
      wordSets: [
        { id: 1, slug: 'jlpt-n5', name: 'JLPT N5', description: null, wordCount: 500, subscriptionState: null },
      ],
    });
    const sets = await vocab.loadWordSets();
    expect(sets).toHaveLength(1);

    fetchMock.mockResolvedValueOnce({
      items: [
        {
          id: 1,
          source: 'anki',
          noteId: 10,
          raw: 'foo',
          reason: 'no_match',
          candidates: null,
          createdAt: '2026-01-01',
        },
      ],
    });
    const unm = await vocab.loadUnmatched();
    expect(unm).toHaveLength(1);

    // Errors delegate to handleApiError
    fetchMock.mockRejectedValueOnce(new Error('net'));
    expect(await vocab.loadOverview(true)).toBeNull();
    fetchMock.mockRejectedValueOnce(new Error('net'));
    expect(await vocab.loadWordSets()).toEqual([]);
    fetchMock.mockRejectedValueOnce(new Error('net'));
    expect(await vocab.loadUnmatched()).toEqual([]);
    expect(handleApiError).toHaveBeenCalledTimes(3);
  });

  test('supports bootstrap, word marks, word set subscriptions, Jiten import, alias, reset, and filter state', async () => {
    const vocab = useVocabulary();
    const ov = makeOverview();
    fetchMock.mockResolvedValue(ov);

    await vocab.loadOverview();

    // setBootstrapRank
    await vocab.setBootstrapRank(2000);
    expect(fetchMock).toHaveBeenCalledWith('/v1/user/vocabulary/bootstrap', { method: 'PATCH', body: { rank: 2000 } });
    expect(posthogCapture).toHaveBeenCalledWith('vocabulary_bootstrap_changed', { rank: 2000 });

    // setLevel brings the lists too, and says whether it was saved
    fetchMock.mockResolvedValueOnce({}).mockResolvedValueOnce({ wordSets: [] });
    expect(await vocab.setLevel('n4')).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith('/v1/user/vocabulary/level', { method: 'PUT', body: { level: 'n4' } });
    expect(fetchMock).toHaveBeenCalledWith('/v1/user/vocabulary/word-sets');
    fetchMock.mockRejectedValueOnce(new Error('net'));
    expect(await vocab.setLevel('zero')).toBe(false);

    // Starting from nothing says nothing of the words they know
    expect(
      hasVocabularyProfile({
        ...ov,
        counts: { known: 0, learning: 0, ignored: 0 },
        frequencyBootstrapRank: 0,
      } as never),
    ).toBe(false);
    expect(
      hasVocabularyProfile({
        ...ov,
        counts: { known: 0, learning: 0, ignored: 0 },
        frequencyBootstrapRank: 800,
      } as never),
    ).toBe(true);

    // markWord sets optimistic override and captures analytics
    await vocab.markWord(42, 'known', 'card');
    expect(vocab.sessionOverrides.value[42]).toBe('known');
    expect(posthogCapture).toHaveBeenCalledWith('vocabulary_state_changed', { to: 'known', where: 'card' });

    // subscribeWordSet
    fetchMock.mockResolvedValueOnce({}).mockResolvedValueOnce({ wordSets: [] }).mockResolvedValueOnce(ov);
    await vocab.subscribeWordSet(1, 'known');
    expect(fetchMock).toHaveBeenCalledWith('/v1/user/vocabulary/word-sets/1', {
      method: 'PUT',
      body: { state: 'known' },
    });
    expect(posthogCapture).toHaveBeenCalledWith('vocabulary_word_set_changed', {
      set_id: 1,
      slug: null,
      state: 'known',
    });

    // importJitenFile
    const jitenFile = { text: async () => JSON.stringify({ words: ['猫'] }) } as unknown as File;
    fetchMock.mockResolvedValueOnce({ matched: 12 }).mockResolvedValueOnce(ov);
    const jitenRes = await vocab.importJitenFile(jitenFile);
    expect(jitenRes).toEqual({ matched: 12 });

    // An FSRS backup is sent without its review logs.
    const backupFile = {
      text: async () =>
        JSON.stringify({ userId: 'u', cards: [{ w: 1, r: 0, s: 2, du: 9, lr: 1, ca: 1, l: [{ ra: 3 }] }] }),
    } as unknown as File;
    fetchMock.mockResolvedValueOnce({ matched: 1 }).mockResolvedValueOnce(ov);
    await vocab.importJitenFile(backupFile);
    expect(fetchMock).toHaveBeenCalledWith('/v1/user/vocabulary/import/jiten', {
      method: 'POST',
      body: { cards: [{ w: 1, s: 2, du: 9, lr: 1 }] },
    });

    // saveAlias
    fetchMock.mockResolvedValueOnce({}).mockResolvedValueOnce({ items: [] }).mockResolvedValueOnce(ov);
    await vocab.saveAlias('ねこ', 1001);
    expect(fetchMock).toHaveBeenCalledWith('/v1/user/vocabulary/aliases', {
      method: 'POST',
      body: { raw: 'ねこ', wordId: 1001 },
    });

    // setComprehensionFilter
    vocab.setComprehensionFilter(1, 'at_most');
    expect(vocab.level.value).toBe(1);
    expect(vocab.mode.value).toBe('at_most');
    expect(posthogCapture).toHaveBeenCalledWith('smart_search_enabled', { level: 1, mode: 'at_most' });

    // resetAll clears level
    fetchMock
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(ov)
      .mockResolvedValueOnce({ wordSets: [] })
      .mockResolvedValueOnce({ items: [] });
    await vocab.resetAll();
    expect(vocab.level.value).toBeNull();
  });

  test('loads and caches class counts and media comprehension stats', async () => {
    const vocab = useVocabulary();
    fetchMock.mockResolvedValueOnce(makeOverview({ revision: 3, access: { unlimited: true } }));
    await vocab.loadOverview();

    fetchMock.mockResolvedValueOnce({ counts: { 0: 5, 1: 12, 2: 3, 3: 1 } });
    await vocab.loadClassCounts({ query: { search: '猫' } });
    expect(vocab.classCounts.value).toEqual({ 0: 5, 1: 12, 2: 3, 3: 1 });

    // Second call with same revision + body hits cache
    const callsBefore = fetchMock.mock.calls.length;
    await vocab.loadClassCounts({ query: { search: '猫' } });
    expect(fetchMock.mock.calls.length).toBe(callsBefore);

    // Media comprehension stats
    fetchMock.mockResolvedValueOnce({
      media: {
        m1: {
          mediaPublicId: 'm1',
          knownWordPct: 80,
          knownSentencePct: 60,
          i1SentencePct: 25,
          i0Count: 60,
          i1Count: 25,
          totalRated: 100,
        },
      },
    });
    await vocab.loadMediaComprehension(['m1', 'm1']);
    expect(vocab.mediaComprehension.value.m1?.i1Count).toBe(25);

    // Already fetched media IDs are skipped
    const callsAfterMedia = fetchMock.mock.calls.length;
    await vocab.loadMediaComprehension(['m1']);
    expect(fetchMock.mock.calls.length).toBe(callsAfterMedia);

    vocab.overview.value = makeOverview({ revision: 3, access: { unlimited: false } });
    fetchMock.mockResolvedValueOnce({ media: { m1: { mediaPublicId: 'm1', knownWordPct: 80, totalRated: 100 } } });
    await vocab.loadMediaComprehension(['m1']);
    expect(vocab.mediaComprehension.value.m1?.knownWordPct).toBe(80);
    expect(vocab.mediaComprehension.value.m1?.i1Count).toBeUndefined();
  });

  test('asks once for how much of each title they know, until their vocabulary changes', async () => {
    const vocab = useVocabulary();
    vocab.overview.value = makeOverview({ revision: 2 });
    const asked = () => fetchMock.mock.calls.filter(([url]) => url === '/v1/search/comprehension/media/coverage');
    fetchMock.mockResolvedValueOnce({ coverage: { m1: { knownWordPct: 81.5, uniqueWordPct: 40 } }, revision: 2 });
    await vocab.loadMediaCoverage(['m1', 'new', 'm1']);
    expect(asked().at(-1)?.[1]).toMatchObject({ body: { mediaPublicIds: ['m1', 'new'] } });
    expect(vocab.mediaCoverage.value).toEqual({ m1: { knownWordPct: 81.5, uniqueWordPct: 40 }, new: null });
    const before = asked().length;
    await vocab.loadMediaCoverage(['m1', 'new']);
    expect(asked()).toHaveLength(before);

    // Without an answer there is no bar, and the next look asks again.
    vocab.overview.value = makeOverview({ revision: 3 });
    fetchMock.mockRejectedValueOnce(new Error('503'));
    await vocab.loadMediaCoverage(['m1']);
    expect(vocab.mediaCoverage.value).toEqual({});
    fetchMock.mockResolvedValueOnce({ coverage: { m1: { knownWordPct: 83 } }, revision: 3 });
    await vocab.loadMediaCoverage(['m1']);
    expect(vocab.mediaCoverage.value).toEqual({ m1: { knownWordPct: 83 } });

    vocab.keepMediaCoverage(['m2'], { m2: { knownWordPct: 12 } });
    expect(vocab.mediaCoverage.value).toEqual({ m1: { knownWordPct: 83 }, m2: { knownWordPct: 12 } });
  });

  test('imports cards from AnkiConnect and handles auto-refresh', async () => {
    const vocab = useVocabulary();
    const globalFetch = vi.fn().mockImplementation(async (_url: string, init?: { body?: string }) => {
      const req = JSON.parse(init?.body ?? '{}') as { action: string };
      if (req.action === 'version') return { ok: true, json: async () => ({ result: 6, error: null }) };
      if (req.action === 'findCards')
        return { ok: true, json: async () => ({ result: [1001, 1003, 1002], error: null }) };
      if (req.action === 'cardsInfo') {
        return {
          ok: true,
          json: async () => ({
            result: [
              {
                cardId: 1001,
                note: 101,
                interval: 30,
                reps: 5,
                lapses: 6,
                queue: 2,
                fields: { Expression: { value: '猫' }, Reading: { value: 'ねこ' } },
              },
              {
                cardId: 1003,
                note: 101,
                interval: 10,
                reps: 2,
                lapses: 1,
                queue: -1,
                fields: { Expression: { value: '猫' }, Reading: { value: 'ねこ' } },
              },
              {
                cardId: 1002,
                note: 102,
                interval: 5,
                reps: 1,
                queue: 1,
                fields: { Expression: { value: '犬' }, Reading: { value: 'いぬ' } },
              },
            ],
            error: null,
          }),
        };
      }
      if (req.action === 'notesInfo') {
        return {
          ok: true,
          json: async () => ({
            result: [
              { noteId: 101, tags: ['leech', 'mining'] },
              { noteId: 102, tags: [] },
            ],
            error: null,
          }),
        };
      }
      return { ok: true, json: async () => ({ result: [], error: null }) };
    });
    vi.stubGlobal('fetch', globalFetch);

    const importStatus = {
      importId: 5,
      chunkTotal: 1,
      chunksReceived: 1,
      totalItems: 2,
      matched: 0,
      ambiguous: 0,
      unmatched: 0,
      skipped: 0,
      durationMs: null,
      error: null,
    };
    fetchMock
      // The upload answers at once; the job's outcome comes from polling.
      .mockResolvedValueOnce({ ...importStatus, status: 'processing' })
      .mockResolvedValueOnce({ ...importStatus, status: 'applied', matched: 2, durationMs: 40 })
      .mockResolvedValueOnce(makeOverview())
      .mockResolvedValueOnce({ items: [] });

    const res = await vocab.importFromAnkiConnect({
      serverAddress: 'http://127.0.0.1:8765',
      decksQuery: 'deck:Mining',
      wordField: 'Expression',
      readingField: 'Reading',
      matureIntervalDays: 21,
    });
    expect(res).toEqual({ matched: 2, ambiguous: 0, unmatched: 0 });
    expect(fetchMock).toHaveBeenCalledWith('/v1/user/vocabulary/import/anki/5');
    expect(posthogCapture).toHaveBeenCalledWith(
      'vocabulary_import_completed',
      expect.objectContaining({ source: 'anki', matched: 2, note_count: 2, chunk_total: 1, silent: false }),
    );
    expect(afterVocabImport).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(
      '/v1/user/vocabulary/import/anki',
      expect.objectContaining({
        body: expect.objectContaining({
          chunkIndex: 0,
          chunkTotal: 1,
          replace: true,
          items: expect.arrayContaining([
            expect.objectContaining({
              noteId: 101,
              isLeech: true,
              cardCount: 2,
              suspendedCount: 1,
              suspended: false,
            }),
          ]),
        }),
      }),
    );
  });

  test('the words of a file from Anki take the place of the ones before, with nothing to read again later', async () => {
    const vocab = useVocabulary();
    const applied = { importId: 6, chunkTotal: 1, chunksReceived: 1, totalItems: 1, matched: 1, ambiguous: 0 };
    fetchMock
      .mockResolvedValueOnce({ ...applied, unmatched: 0, skipped: 0, status: 'applied', durationMs: 9, error: null })
      .mockResolvedValueOnce(makeOverview())
      .mockResolvedValueOnce({ items: [] });
    const note = {
      noteId: 0,
      rawWord: '猫',
      intervalDays: 40,
      reps: 5,
      lapses: 0,
      isLeech: false,
      cardCount: 1,
      suspendedCount: 0,
      suspended: false,
    };
    expect(await vocab.importAnkiFile([note])).toEqual({ matched: 1, ambiguous: 0, unmatched: 0 });
    expect(fetchMock).toHaveBeenCalledWith(
      '/v1/user/vocabulary/import/anki',
      expect.objectContaining({ body: expect.objectContaining({ items: [note], config: null, replace: true }) }),
    );
  });

  test('each type of note has its word in its own field', async () => {
    const vocab = useVocabulary();
    const answers: Record<string, unknown> = {
      findCards: [1, 2],
      cardsInfo: [
        { note: 1, modelName: 'A', interval: 40, reps: 5, queue: 2, fields: { Palabra: { value: '猫' } } },
        {
          note: 2,
          modelName: 'B',
          interval: 40,
          reps: 5,
          queue: 2,
          fields: { Palabra: { value: '鳥が飛ぶ' }, Clave: { value: '鳥' } },
        },
      ],
      notesInfo: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: { body: string }) => ({
        json: async () => ({ result: answers[JSON.parse(init.body).action], error: null }),
      })),
    );
    fetchMock
      .mockResolvedValueOnce({ importId: 7, status: 'applied', matched: 2, ambiguous: 0, unmatched: 0 })
      .mockResolvedValueOnce(makeOverview())
      .mockResolvedValueOnce({ items: [] });
    await vocab.importFromAnkiConnect({
      serverAddress: 'http://127.0.0.1:8765',
      decksQuery: 'deck:Core',
      wordField: 'Palabra',
      wordFields: { A: 'Palabra', B: 'Clave' },
      matureIntervalDays: 21,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/v1/user/vocabulary/import/anki',
      expect.objectContaining({
        body: expect.objectContaining({
          items: [expect.objectContaining({ rawWord: '猫' }), expect.objectContaining({ rawWord: '鳥' })],
        }),
      }),
    );
  });

  test('uploads a large Anki collection in chunks and reports a failed background apply', async () => {
    const vocab = useVocabulary();
    const NOTES = 4_500;
    const globalFetch = vi.fn().mockImplementation(async (_url: string, init?: { body?: string }) => {
      const req = JSON.parse(init?.body ?? '{}') as { action: string; params?: { cards?: number[] } };
      if (req.action === 'findCards') {
        return {
          ok: true,
          json: async () => ({ result: Array.from({ length: NOTES }, (_, i) => i + 1), error: null }),
        };
      }
      if (req.action === 'cardsInfo') {
        const cards = (req.params?.cards ?? []).map((id) => ({
          cardId: id,
          note: id,
          interval: 0,
          reps: 0,
          queue: 0,
          fields: { Expression: { value: '猫' } },
        }));
        return { ok: true, json: async () => ({ result: cards, error: null }) };
      }
      return { ok: true, json: async () => ({ result: [], error: null }) };
    });
    vi.stubGlobal('fetch', globalFetch);

    const base = { importId: 9, chunkTotal: 3, totalItems: NOTES, matched: 0, ambiguous: 0, unmatched: 0, skipped: 0 };
    fetchMock
      .mockResolvedValueOnce({ ...base, status: 'reading', chunksReceived: 1, durationMs: null, error: null })
      .mockResolvedValueOnce({ ...base, status: 'reading', chunksReceived: 2, durationMs: null, error: null })
      .mockResolvedValueOnce({ ...base, status: 'processing', chunksReceived: 3, durationMs: null, error: null })
      .mockResolvedValueOnce({ ...base, status: 'failed', chunksReceived: 3, durationMs: 12, error: 'import_failed' });

    const res = await vocab.importFromAnkiConnect({
      serverAddress: 'http://127.0.0.1:8765',
      decksQuery: 'deck:Mining',
      wordField: 'Expression',
      matureIntervalDays: 21,
    });
    expect(res).toBeNull();

    const uploads = fetchMock.mock.calls.filter(([url]) => url === '/v1/user/vocabulary/import/anki');
    expect(uploads.map(([, init]) => [init.body.importId, init.body.chunkIndex, init.body.items.length])).toEqual([
      [undefined, 0, 2_000],
      [9, 1, 2_000],
      [9, 2, 500],
    ]);
    expect(uploads.every(([, init]) => init.body.chunkTotal === 3 && init.body.replace === true)).toBe(true);
    expect(uploads.map(([, init]) => init.body.totalItems)).toEqual([NOTES, undefined, undefined]);
    expect(posthogCapture).toHaveBeenCalledWith(
      'vocabulary_import_failed',
      expect.objectContaining({ source: 'anki', reason: 'failed', note_count: NOTES, chunk_total: 3, silent: false }),
    );
    expect(posthogCapture).not.toHaveBeenCalledWith('vocabulary_import_completed', expect.anything());
    expect(handleApiError).toHaveBeenCalledWith(
      'vocabulary.importAnki',
      expect.anything(),
      expect.objectContaining({ toastKey: 'vocabulary.importAnkiFailed' }),
    );
  });

  test('refuses an Anki collection past the import cap before uploading anything', async () => {
    const vocab = useVocabulary();
    const NOTES = 100_001;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (_url: string, init?: { body?: string }) => {
        const req = JSON.parse(init?.body ?? '{}') as { action: string; params?: { cards?: number[] } };
        if (req.action === 'findCards') {
          return {
            ok: true,
            json: async () => ({ result: Array.from({ length: NOTES }, (_, i) => i + 1), error: null }),
          };
        }
        if (req.action === 'cardsInfo') {
          const cards = (req.params?.cards ?? []).map((id) => ({
            cardId: id,
            note: id,
            interval: 30,
            reps: 5,
            queue: 2,
            fields: { Expression: { value: '猫' } },
          }));
          return { ok: true, json: async () => ({ result: cards, error: null }) };
        }
        return { ok: true, json: async () => ({ result: [], error: null }) };
      }),
    );

    const res = await vocab.importFromAnkiConnect({
      serverAddress: 'http://127.0.0.1:8765',
      decksQuery: 'deck:Mining',
      wordField: 'Expression',
      matureIntervalDays: 21,
    });
    expect(res).toBeNull();
    expect(fetchMock.mock.calls.filter(([url]) => url === '/v1/user/vocabulary/import/anki')).toHaveLength(0);
    expect(handleApiError).toHaveBeenCalledWith(
      'vocabulary.importAnki',
      expect.anything(),
      expect.objectContaining({ toastKey: 'vocabulary.importAnkiTooLarge' }),
    );
  });

  test('falls back to one-by-one merged chunks against a server from before background imports', async () => {
    const vocab = useVocabulary();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (_url: string, init?: { body?: string }) => {
        const req = JSON.parse(init?.body ?? '{}') as { action: string; params?: { cards?: number[] } };
        if (req.action === 'findCards') {
          return {
            ok: true,
            json: async () => ({ result: Array.from({ length: 2_500 }, (_, i) => i + 1), error: null }),
          };
        }
        if (req.action === 'cardsInfo') {
          const cards = (req.params?.cards ?? []).map((id) => ({
            cardId: id,
            note: id,
            interval: 3,
            reps: 2,
            queue: 2,
            fields: { Expression: { value: '猫' } },
          }));
          return { ok: true, json: async () => ({ result: cards, error: null }) };
        }
        return { ok: true, json: async () => ({ result: [], error: null }) };
      }),
    );
    fetchMock
      .mockResolvedValueOnce({ matched: 3, ambiguous: 1, unmatched: 0 })
      .mockResolvedValueOnce({ matched: 2, ambiguous: 0, unmatched: 1 })
      .mockResolvedValueOnce(makeOverview())
      .mockResolvedValueOnce({ items: [] });

    const res = await vocab.importFromAnkiConnect({
      serverAddress: 'http://127.0.0.1:8765',
      decksQuery: 'deck:Mining',
      wordField: 'Expression',
      matureIntervalDays: 21,
    });
    expect(res).toEqual({ matched: 5, ambiguous: 1, unmatched: 1 });
    const uploads = fetchMock.mock.calls.filter(([url]) => url === '/v1/user/vocabulary/import/anki');
    // Only the first chunk replaces; the second merges, as the old server expects.
    expect(uploads.map(([, init]) => init.body.replace)).toEqual([true, false]);
    expect(uploads[1]![1].body.chunkTotal).toBeUndefined();
  });

  test('reports a silent background Anki refresh that fails, without a toast', async () => {
    const vocab = useVocabulary();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (_url: string, init?: { body?: string }) => {
        const req = JSON.parse(init?.body ?? '{}') as { action: string };
        if (req.action === 'findCards') return { ok: true, json: async () => ({ result: [1], error: null }) };
        return {
          ok: true,
          json: async () => ({
            result: [{ cardId: 1, note: 1, interval: 3, reps: 2, queue: 2, fields: { Expression: { value: '猫' } } }],
            error: null,
          }),
        };
      }),
    );
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('Gateway Timeout'), { status: 504 }));

    const res = await vocab.importFromAnkiConnect({
      serverAddress: 'http://127.0.0.1:8765',
      decksQuery: 'deck:Mining',
      wordField: 'Expression',
      matureIntervalDays: 21,
      silent: true,
      incremental: true,
    });
    expect(res).toBeNull();
    expect(posthogCapture).toHaveBeenCalledWith(
      'vocabulary_import_failed',
      expect.objectContaining({ silent: true, incremental: true, chunk_index: 0, chunk_total: 1, note_count: 1 }),
    );
    expect(handleApiError).toHaveBeenCalledWith(
      'vocabulary.importAnki',
      expect.anything(),
      expect.objectContaining({ toastKey: false }),
    );
  });

  test('does not report a silent Anki refresh cut off by leaving the page', async () => {
    const vocab = useVocabulary();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (_url: string, init?: { body?: string }) => {
        const req = JSON.parse(init?.body ?? '{}') as { action: string };
        if (req.action === 'findCards') return { ok: true, json: async () => ({ result: [1], error: null }) };
        return {
          ok: true,
          json: async () => ({
            result: [{ cardId: 1, note: 1, interval: 3, reps: 2, queue: 2, fields: { Expression: { value: '猫' } } }],
            error: null,
          }),
        };
      }),
    );
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    setPageLeavingForTest(true);

    try {
      const res = await vocab.importFromAnkiConnect({
        serverAddress: 'http://127.0.0.1:8765',
        decksQuery: 'deck:Mining',
        wordField: 'Expression',
        matureIntervalDays: 21,
        silent: true,
        incremental: true,
      });
      expect(res).toBeNull();
      expect(posthogCapture).not.toHaveBeenCalledWith('vocabulary_import_failed', expect.anything());
      expect(handleApiError).not.toHaveBeenCalled();
    } finally {
      setPageLeavingForTest(false);
    }
  });

  test('supports text, JPDB, WaniKani imports, bulk marks, dismissing non-words, and clearing a source', async () => {
    const vocab = useVocabulary();
    const ov = makeOverview();

    // importTextList (ok + error)
    fetchMock.mockResolvedValueOnce({ matched: 4, ambiguous: 1, unmatched: 0 }).mockResolvedValueOnce(ov);
    expect(await vocab.importTextList({ text: '猫\n犬', state: 'known' })).toEqual({
      matched: 4,
      ambiguous: 1,
      unmatched: 0,
    });
    fetchMock.mockRejectedValueOnce(new Error('fail'));
    expect(await vocab.importTextList({ text: '猫', state: 'known' })).toBeNull();

    // importJpdb with reviewsFile (ok + error)
    const reviewsFile = { text: async () => JSON.stringify({ cards: [] }) } as unknown as File;
    fetchMock.mockResolvedValueOnce({ matched: 10, ambiguous: 0, unmatched: 2 }).mockResolvedValueOnce(ov);
    expect(await vocab.importJpdb({ apiKey: ' k ', reviewsFile })).toEqual({
      matched: 10,
      ambiguous: 0,
      unmatched: 2,
    });
    fetchMock.mockRejectedValueOnce(new Error('fail'));
    expect(await vocab.importJpdb({ apiKey: 'k' })).toBeNull();

    // importWaniKani (ok + error)
    fetchMock.mockResolvedValueOnce({ matched: 20, ambiguous: 0, unmatched: 1 }).mockResolvedValueOnce(ov);
    expect(await vocab.importWaniKani({ apiKey: 'wk', minKnownStage: 5, includeLearning: true })).toEqual({
      matched: 20,
      ambiguous: 0,
      unmatched: 1,
    });
    fetchMock.mockRejectedValueOnce(new Error('fail'));
    expect(await vocab.importWaniKani({ apiKey: 'wk', minKnownStage: 5, includeLearning: false })).toBeNull();

    // markWordsBulk (ok + error)
    fetchMock.mockResolvedValueOnce({}).mockResolvedValueOnce(ov);
    await vocab.markWordsBulk([10, 11], 'known');
    expect(vocab.sessionOverrides.value[10]).toBe('known');
    fetchMock.mockRejectedValueOnce(new Error('fail'));
    await vocab.markWordsBulk([10, 12], 'ignored');
    // A rejected write (a 429, say) never leaves a mark on the page that the server did not save.
    expect(vocab.sessionOverrides.value[10]).toBe('known');
    expect(12 in vocab.sessionOverrides.value).toBe(false);
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('Too Many Requests'), { status: 429 }));
    await vocab.markWord(10, 'learning');
    expect(vocab.sessionOverrides.value[10]).toBe('known');
    fetchMock.mockRejectedValueOnce(new Error('fail'));
    await vocab.markWord(13, 'known');
    expect(13 in vocab.sessionOverrides.value).toBe(false);

    // dismissNonWordUnmatched (ok + error)
    fetchMock.mockResolvedValueOnce({ dismissed: 3 }).mockResolvedValueOnce({ items: [] }).mockResolvedValueOnce(ov);
    expect(await vocab.dismissNonWordUnmatched()).toBe(3);
    fetchMock.mockRejectedValueOnce(new Error('fail'));
    expect(await vocab.dismissNonWordUnmatched()).toBe(0);

    // clearSource (ok + error)
    fetchMock.mockResolvedValueOnce({}).mockResolvedValueOnce(ov).mockResolvedValueOnce({ items: [] });
    expect(await vocab.clearSource('jpdb')).toBe(true);
    fetchMock.mockRejectedValueOnce(new Error('fail'));
    expect(await vocab.clearSource('jpdb')).toBe(false);
  });
});
