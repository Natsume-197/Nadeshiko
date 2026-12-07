// @vitest-environment happy-dom
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { ref } from 'vue';

const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({ handleApiError: (...a: unknown[]) => handleApiError(...a) }));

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
vi.stubGlobal('usePostHog', () => ({ capture: posthogCapture }));

const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);

import { useVocabulary, type VocabularyOverview } from './useVocabulary';

function makeOverview(overrides: Partial<VocabularyOverview> = {}): VocabularyOverview {
  return {
    enabled: true,
    revision: 1,
    frequencyBootstrapRank: null,
    counts: { known: 100, learning: 10, ignored: 5, manualMarks: 2, activeWordSets: 1 },
    sources: [],
    ankiConfig: null,
    unmatchedByReason: {},
    access: { unlimited: false, trialActive: false, trialAvailable: true, trialEndsAt: null },
    quota: { used: 0, remaining: 10, limit: 10, resetAtUtc: '2026-12-02T00:00:00Z' },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  stateStore.clear();
  isLoggedIn.value = true;
  localStorage.clear();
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
  vi.stubGlobal('$fetch', fetchMock);
});

describe('useVocabulary', () => {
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

  test('supports bootstrap, word marks, word set subscriptions, Jiten import, alias, trial, reset, and filter state', async () => {
    const vocab = useVocabulary();
    const ov = makeOverview();
    fetchMock.mockResolvedValue(ov);

    await vocab.loadOverview();

    // setBootstrapRank
    await vocab.setBootstrapRank(2000);
    expect(fetchMock).toHaveBeenCalledWith('/v1/user/vocabulary/bootstrap', { method: 'PATCH', body: { rank: 2000 } });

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

    // importJitenFile
    const jitenFile = { text: async () => JSON.stringify({ words: ['猫'] }) } as unknown as File;
    fetchMock.mockResolvedValueOnce({ matched: 12 }).mockResolvedValueOnce(ov);
    const jitenRes = await vocab.importJitenFile(jitenFile);
    expect(jitenRes).toEqual({ matched: 12 });

    // saveAlias
    fetchMock.mockResolvedValueOnce({}).mockResolvedValueOnce({ items: [] }).mockResolvedValueOnce(ov);
    await vocab.saveAlias('ねこ', 1001);
    expect(fetchMock).toHaveBeenCalledWith('/v1/user/vocabulary/aliases', {
      method: 'POST',
      body: { raw: 'ねこ', wordId: 1001 },
    });

    // activateTrial
    fetchMock.mockResolvedValueOnce({}).mockResolvedValueOnce(ov);
    expect(await vocab.activateTrial()).toBe(true);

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
    fetchMock.mockResolvedValueOnce(makeOverview({ revision: 3 }));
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

    fetchMock
      .mockResolvedValueOnce({ matched: 2, ambiguous: 0, unmatched: 0 })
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
    expect(fetchMock).toHaveBeenCalledWith(
      '/v1/user/vocabulary/import/anki',
      expect.objectContaining({
        body: expect.objectContaining({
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
    await vocab.markWordsBulk([12], 'ignored');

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
