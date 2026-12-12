// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ref, shallowRef } from 'vue';
import type { HealthSession } from '~/utils/liveLeeches';
import { clearMemoryLeechUndos } from '~/utils/leechUndoStore';

enableAutoUnmount(afterEach);

const quotaMock = vi.hoisted(() => vi.fn());
vi.mock('~/utils/cardRescueQuota', () => ({ requestRescueQuota: quotaMock }));
const freeQuota = { allowed: true, unlimited: false, remaining: 1, limit: 5, resetAtUtc: '2026-12-14T00:00:00.000Z' };

const findNotes = vi.fn();
const batchResponse = vi.fn();
const fetchMock = vi.fn();
const previewMock = vi.fn();
const hidePlayerMock = vi.fn();
const markWordMock = vi.fn();
const loadOverviewMock = vi.fn();
const ankiConnectMock = vi.fn();
const ankiGetSnapshotMock = vi.fn();
const ankiUpdateLeechNoteMock = vi.fn();
const ankiRevertLeechNoteMock = vi.fn();
const ankiGuiBrowseMock = vi.fn();

const activeProfile = ref({
  id: 'p1',
  name: 'Default',
  deck: 'Mining',
  model: 'Lapis',
  key: 'Expression',
  serverAddress: 'http://127.0.0.1:8765',
  fields: [
    { key: 'Expression', value: '{word}' },
    { key: 'Sentence', value: '{sentence-jp}' },
    { key: 'SentenceAudio', value: '{sentence-audio}' },
    { key: 'Picture', value: '{image}' },
  ],
});

vi.stubGlobal('userStore', () => ({ userId: 'reader' }));
vi.stubGlobal('$fetch', fetchMock);
vi.stubGlobal('useI18n', () => ({
  t: (k: string, args?: { n: number }) => (args?.n == null ? k : k + ' ' + args.n),
  locale: ref('es'),
}));
vi.stubGlobal('useLocalePath', () => (p: string) => `/es${p}`);
vi.stubGlobal('useFormat', () => ({ formatNumber: (n: number) => String(n) }));
vi.stubGlobal('useMediaName', () => ({ mediaName: (m: { nameEn?: string }) => m.nameEn ?? 'Anime' }));
vi.stubGlobal('usePostHog', () => ({ capture: vi.fn() }));
vi.stubGlobal('useToastSuccess', vi.fn());
vi.stubGlobal('useToastError', vi.fn());
vi.stubGlobal('useToastInfo', vi.fn());
vi.stubGlobal('useContentRating', () => ({ shouldBlur: () => false }));

vi.mock('~/composables/useVocabulary', () => ({
  useVocabulary: () => ({
    overview: ref({ ankiConfig: { decks_query: 'deck:Mining', word_field: 'Expression' } }),
    loadOverview: loadOverviewMock,
    markWord: markWordMock,
  }),
}));

vi.mock('~/stores/player', () => ({
  usePlayerStore: () => ({
    isPlaying: false,
    currentResult: null,
    get isPreview() {
      return previewMock.mock.calls.length > hidePlayerMock.mock.calls.length;
    },
    playPreview: previewMock,
    hidePlayer: hidePlayerMock,
  }),
}));

vi.mock('~/stores/anki', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/stores/anki')>();
  return {
    ...actual,
    ankiStore: () => ({
      executeAction: vi.fn(async (action: string, params: object) => {
        const batch = batchResponse(action, params);
        if (batch) return batch;
        if (action === 'findNotes') return { result: await findNotes() };
        if (action === 'notesInfo')
          return {
            result: [
              {
                noteId: 999888,
                cards: [111],
                tags: ['leech'],
                modelName: 'Lapis',
                fields: { Expression: { value: '勇気' }, Sentence: { value: 'private sentence' } },
              },
            ],
          };
        if (action === 'cardsInfo')
          return { result: [{ note: 999888, cardId: 111, deckName: 'Mining', queue: -1, lapses: 12 }] };
        return { result: { 111: [{ type: 1, ease: 1, id: Date.now() }] } };
      }),
      profiles: [activeProfile.value],
      get activeProfile() {
        return activeProfile.value;
      },
      requestPermission: ankiConnectMock,
      getNoteSnapshot: ankiGetSnapshotMock,
      findNoteForLeech: vi.fn(),
      updateLeechNote: ankiUpdateLeechNoteMock,
      revertLeechNote: ankiRevertLeechNoteMock,
      guiBrowse: ankiGuiBrowseMock,
      retrieveMediaDataUrl: vi.fn().mockResolvedValue('data:image/webp;base64,AAAA'),
    }),
  };
});

import LeechesPage from './leeches.vue';

function makeLeechResponse(overrides: Record<string, unknown> = {}) {
  return {
    total: 1,
    hasAnkiSource: true,
    hasWatchedMedia: true,
    spoilerGuardEnabled: true,
    busy: false,
    items: [
      {
        wordId: 500,
        headword: '勇気',
        reading: 'ゆうき',
        gloss: 'courage',
        rank: 1200,
        jlpt: 'N3',
        state: 'learning',
        lapses: 7,
        isLeech: true,
        cardCount: 1,
        suspendedCount: 1,
        ankiNoteId: 999888,
        clips: [
          {
            watchedMatch: true,
            matchTier: 'i1',
            result: {
              segment: {
                publicId: 'seg-101',
                episode: 2,
                position: 10,
                startTimeMs: 1000,
                endTimeMs: 3000,
                textJa: { content: '勇気を出して', tokens: [] },
                textEn: { content: 'Be brave' },
                textEs: { content: 'Ten valor' },
                urls: {
                  audioUrl: 'https://cdn.nadeshiko.co/seg-101.opus',
                  imageUrl: 'https://cdn.nadeshiko.co/seg-101.webp',
                },
              },
              media: {
                publicId: 'media-42',
                nameEn: 'Bocchi the Rock',
                nameJa: 'ぼっち・ざ・ろっく',
                nameRomaji: 'Bocchi the Rock',
                category: 'ANIME',
              },
            },
          },
        ],
      },
    ],
    ...overrides,
  };
}

function mountPage(
  count = ref<number | null>(null),
  view: 'cards' | 'leeches' = 'leeches',
  cardHealthSession = shallowRef<HealthSession | null>(null),
) {
  const page = mount(LeechesPage, {
    global: {
      provide: { cardHealthCount: count, cardHealthSession },
      mocks: { $t: (k: string) => k },
      stubs: {
        UiBaseIcon: true,
        CommonBaseModal: { props: ['open'], template: '<div v-if="open"><slot /></div>' },
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        SegmentContainer: { props: ['searchData'], template: '<div data-testid="stub-segment-container" />' },
      },
    },
  });
  // Tests of the queue's actions explicitly visit the Leeches tab.
  if (view === 'leeches') void page.get('[data-testid=tab-leeches]').trigger('click');
  return page;
}

beforeEach(() => {
  vi.clearAllMocks();
  quotaMock.mockReset().mockResolvedValue({ ...freeQuota, unlimited: true, remaining: null });
  sessionStorage.clear();
  findNotes.mockReset();
  batchResponse.mockReset();
  clearMemoryLeechUndos();
  loadOverviewMock.mockResolvedValue(null);
  ankiConnectMock.mockResolvedValue('granted');
  ankiGetSnapshotMock.mockResolvedValue({
    noteId: 999888,
    modelName: 'Lapis',
    fields: {
      Expression: '勇気',
      Sentence: '古い例文',
      SentenceAudio: '[sound:old.mp3]',
      Picture: '<img src="old.webp">',
    },
    tags: ['leech'],
    cards: [111],
    suspendedCardIds: [111],
  });
  ankiUpdateLeechNoteMock.mockResolvedValue({
    noteId: 999888,
    wordId: 500,
    headword: '勇気',
    previousFields: { Sentence: '古い例文', SentenceAudio: '[sound:old.mp3]', Picture: '<img src="old.webp">' },
    removedLeechTag: true,
    unsuspendedCardIds: [111],
    segmentPublicId: 'seg-101',
    updatedAt: Date.now(),
  });
  ankiRevertLeechNoteMock.mockResolvedValue(true);
});

describe('/user/leeches', () => {
  test('keeps the first-load placeholder when the import fails before local permission arrives', async () => {
    vi.useFakeTimers();
    try {
      let grant!: (value: string) => void;
      ankiConnectMock.mockReturnValueOnce(
        new Promise<string>((resolve) => {
          grant = resolve;
        }),
      );
      fetchMock.mockRejectedValueOnce(new Error('import unavailable'));
      findNotes.mockReturnValue([]);
      const page = mountPage(ref(null), 'cards');
      await vi.advanceTimersByTimeAsync(1600);
      expect(page.find('[data-testid=health-first-read]').exists()).toBe(true);
      expect(page.text()).not.toContain('mining.leeches.loadError');
      expect(page.text()).not.toContain('mining.leeches.ankiOffline');
      expect(page.find('[data-testid=leeches-no-anki]').exists()).toBe(false);
      grant('granted');
      await vi.advanceTimersByTimeAsync(10);
      expect(page.find('[data-testid=health-first-read]').exists()).toBe(false);
      expect(page.find('[data-testid=health-empty]').exists()).toBe(true);
      expect(page.text()).not.toContain('cardHealth.failed');
      page.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  test('does not request imported data while a granted local search is still running', async () => {
    vi.useFakeTimers();
    try {
      let resolveSearch!: (ids: number[]) => void;
      findNotes
        .mockReturnValueOnce(
          new Promise<number[]>((resolve) => {
            resolveSearch = resolve;
          }),
        )
        .mockReturnValue([]);
      const page = mountPage(ref(null), 'cards');
      await vi.advanceTimersByTimeAsync(2300);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(page.get('[data-testid=health-first-read]').attributes('aria-busy')).toBe('true');
      resolveSearch([]);
      await vi.advanceTimersByTimeAsync(10);
      expect(page.find('[data-testid=health-empty]').exists()).toBe(true);
      page.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  test('guides a disconnected first visit through retry and missing mapping without duplicate warnings', async () => {
    const model = activeProfile.value.model;
    activeProfile.value.model = '';
    try {
      ankiConnectMock.mockResolvedValueOnce(null).mockResolvedValue('granted');
      fetchMock.mockResolvedValue(makeLeechResponse({ total: 0, hasAnkiSource: false, items: [] }));
      findNotes.mockReturnValue([]);
      const page = mountPage(ref(null), 'cards');
      await flushPromises();
      const setup = page.get('[data-testid=leeches-no-anki]');
      expect(setup.get('a').attributes('href')).toBe('/es/user/sync');
      expect(page.find('[data-testid=health-mapping]').exists()).toBe(false);
      expect(page.find('[role=alert]').exists()).toBe(false);
      await setup.get('button').trigger('click');
      await flushPromises();
      expect(page.find('[data-testid=leeches-no-anki]').exists()).toBe(false);
      expect(page.get('[data-testid=health-mapping]').text()).toContain('cardHealth.needMapping');
      expect(ankiConnectMock).toHaveBeenCalledTimes(2);
      page.unmount();
    } finally {
      activeProfile.value.model = model;
    }
  });

  test('a failed local queue hands off to the imported page without a second scan error', async () => {
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') return { result: [1] };
      if (action === 'getMediaFilesNames') return { result: [] };
      if (action === 'notesInfo')
        return { result: params.notes.map((noteId: number) => ({ noteId, cards: [1], fields: {} })) };
      if (action === 'cardsInfo') return { result: null, error: 'offline' };
    });
    fetchMock.mockResolvedValue(makeLeechResponse());
    const page = mountPage(ref(null), 'cards');
    await flushPromises();
    expect(page.find('[data-testid=leech-row-500]').exists()).toBe(true);
    expect(page.text()).not.toContain('cardHealth.failed');
    expect(page.find('[data-testid=health-first-read]').exists()).toBe(false);
    page.unmount();
  });

  test('does not report a partial queue count as the collection total', async () => {
    findNotes.mockReturnValue(Array.from({ length: 21 }, (_, i) => i + 1));
    let finish!: () => void;
    const wait = new Promise<void>((resolve) => {
      finish = resolve;
    });
    batchResponse.mockImplementation((action, params) => {
      if (action === 'notesInfo') {
        const result = params.notes.map((noteId: number) => ({
          noteId,
          cards: [noteId],
          tags: noteId === 21 ? ['leech'] : [],
          fields: { Expression: { value: '勇気' } },
        }));
        return params.notes.length === 1 ? wait.then(() => ({ result })) : { result };
      }
      if (action === 'cardsInfo')
        return {
          result: params.cards.map((note: number) => ({
            note,
            cardId: note,
            lapses: 10,
            deckName: 'Mining',
          })),
        };
    });
    fetchMock.mockImplementation(async (url: string) => (url.includes('/search?') ? { words: [] } : { clips: [] }));
    const count = ref<number | null>(null);
    const page = mountPage(count);
    await flushPromises();
    expect(count.value).toBeNull();
    expect(page.find('[data-testid="leeches-empty"]').exists()).toBe(false);
    expect(page.text()).toContain('20 / 21');
    finish();
    await flushPromises();
    expect(count.value).toBeNull();
    expect(page.get('[data-testid="tab-risk"]').text()).toContain('20');
    expect(page.find('[data-testid="leech-row--21"]').exists()).toBe(true);
  });

  test('opens All, shares the complete count before the last batch and reads each note once', async () => {
    const queueIds = Array.from({ length: 25 }, (_, i) => i + 1);
    let completeQueue!: () => void;
    let completeAll!: () => void;
    const queueGate = new Promise<void>((resolve) => {
      completeQueue = resolve;
    });
    const allGate = new Promise<void>((resolve) => {
      completeAll = resolve;
    });
    const reads: number[] = [];
    const reviewed: number[] = [];
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') return { result: params.query.includes('tag:leech') ? queueIds : [...queueIds, 26] };
      if (action === 'getMediaFilesNames') return { result: [] };
      if (action === 'notesInfo') {
        reads.push(...params.notes);
        const result = params.notes.map((id: number) => ({
          noteId: id,
          modelName: 'Lapis',
          cards: [id],
          tags: id <= 25 ? ['leech'] : [],
          fields: { Expression: { value: '語' + id }, Sentence: { value: '例文' + id } },
        }));
        if (params.notes[0] === 21) return queueGate.then(() => ({ result }));
        if (params.notes[0] === 26) return allGate.then(() => ({ result }));
        return { result };
      }
      if (action === 'cardsInfo')
        return {
          result: params.cards.map((id: number) => ({
            cardId: id,
            note: id,
            lapses: 9,
            queue: 0,
            deckName: 'Mining',
          })),
        };
      if (action === 'getReviewsOfCards') {
        reviewed.push(...params.cards);
        return {
          result: Object.fromEntries(
            params.cards.map((id: number) => [id, [{ type: 1, ease: 1, id: Date.now() - (26 - id) * 86400000 }]]),
          ),
        };
      }
    });
    fetchMock.mockResolvedValue({ words: [] });
    const count = ref<number | null>(null);
    const page = mountPage(count, 'cards');
    await flushPromises();
    expect(page.get('[data-testid=tab-cards]').attributes('aria-pressed')).toBe('true');
    expect(page.get('[data-testid=tab-cards]').text()).toContain('26');
    expect(page.get('[data-testid=health-progress]').text()).toBe('20 / 26');
    expect(count.value).toBe(26);
    expect(page.findAll('[role=status]')).toHaveLength(1);
    expect(page.findAll('tbody tr')).toHaveLength(20);
    expect(reads).toContain(26);
    expect(reviewed).toHaveLength(20);
    expect(page.get('tbody tr td:nth-child(5)').text()).not.toContain('—');
    expect(page.find('[data-testid=scan]').exists()).toBe(false);
    completeQueue();
    await flushPromises();
    expect(page.findAll('[role=status]')).toHaveLength(1);
    expect(reviewed).toHaveLength(20);
    completeAll();
    await flushPromises();
    expect(page.find('[data-testid=health-progress]').exists()).toBe(false);
    expect(page.get('[data-testid=tab-cards]').text()).toContain('26');
    expect(reads.sort((a, b) => a - b)).toEqual([...queueIds, 26]);
    expect(count.value).toBe(26);
    await page.get('[data-testid=tab-leeches]').trigger('click');
    await page.get('select[aria-label="mining.leeches.order"]').setValue('recent');
    await flushPromises();
    expect(reviewed).toHaveLength(25);
    expect(page.get('tbody tr').attributes('data-note')).toBe('25');
  });

  test('with no leeches, shows the first page and the full total before media and remaining notes arrive', async () => {
    const ids = Array.from({ length: 45 }, (_, i) => i + 1);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') return { result: params.query.includes('tag:leech') ? [] : ids };
      if (action === 'getMediaFilesNames') return gate.then(() => ({ result: [] }));
      if (action === 'notesInfo')
        return {
          result: params.notes.map((id: number) => ({
            noteId: id,
            modelName: 'Lapis',
            cards: [id],
            fields: { Expression: { value: '語' + id } },
          })),
        };
      if (action === 'cardsInfo') return { result: [] };
    });
    const count = ref<number | null>(null);
    const page = mountPage(count, 'cards');
    await flushPromises();
    expect(count.value).toBe(45);
    expect(page.findAll('tbody tr')).toHaveLength(20);
    expect(page.get('[data-note="1"]').text()).toContain('語1');
    release();
    await flushPromises();
    expect(page.get('[data-testid=tab-cards]').text()).toContain('45');
    expect(page.get('[data-testid=tab-leeches]').text()).toContain('0');
    expect(page.find('[data-testid=health-progress]').exists()).toBe(false);
    await page.get('[data-testid=tab-leeches]').trigger('click');
    expect(count.value).toBe(45);
  });

  test('can search the next page of notes before the final batch arrives', async () => {
    const ids = Array.from({ length: 321 }, (_, i) => i + 1);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') return { result: params.query.includes('tag:leech') ? [] : ids };
      if (action === 'getMediaFilesNames' || action === 'cardsInfo') return { result: [] };
      if (action !== 'notesInfo') return;
      const result = params.notes.map((noteId: number) => ({
        noteId,
        modelName: 'Lapis',
        cards: [noteId],
        fields: { Expression: { value: '語' + noteId } },
      }));
      return params.notes[0] === 321 ? gate.then(() => ({ result })) : { result };
    });
    const page = mountPage(ref(null), 'cards');
    await flushPromises();
    await page.get('input[type=search]').setValue('語319');
    expect(page.get('[data-note="319"]').text()).toContain('語319');
    expect(page.find('[data-testid=health-progress]').exists()).toBe(true);
    release();
    await flushPromises();
    expect(page.get('[data-note="319"]').text()).toContain('語319');
    expect(page.find('[data-testid=health-progress]').exists()).toBe(false);
    page.unmount();
  });

  test('reads 5555 notes once and avoids rereading unchanged fields and scheduling data on return', async () => {
    const ids = Array.from({ length: 5555 }, (_, i) => i + 1);
    const notes: number[] = [];
    const cards: number[] = [];
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') {
        if (params.query.includes('rated:2')) return { result: [] };
        return { result: params.query.includes('tag:leech') ? ids.slice(0, 2232) : ids };
      }
      if (action === 'getMediaFilesNames') return { result: [] };
      if (action === 'notesInfo') {
        notes.push(params.notes.length);
        return {
          result: params.notes.map((id: number) => ({
            noteId: id,
            modelName: 'Lapis',
            cards: [id],
            tags: id <= 319 ? ['leech'] : [],
            fields: { Expression: { value: '単語' + id }, Sentence: { value: '例文' + id } },
          })),
        };
      }
      if (action === 'cardsInfo') {
        cards.push(params.cards.length);
        return {
          result: params.cards.map((id: number) => ({
            cardId: id,
            note: id,
            lapses: 8,
            queue: 0,
            deckName: 'Mining',
          })),
        };
      }
      if (action === 'getReviewsOfCards') return { result: {} };
    });
    const count = ref<number | null>(null);
    const page = mountPage(count, 'cards');
    await flushPromises();
    await vi.waitFor(() => expect(page.find('[data-testid=health-progress]').exists()).toBe(false), { timeout: 5000 });
    expect(count.value).toBe(5555);
    expect(page.get('[data-testid=tab-leeches]').text()).toContain('319');
    expect(page.get('[data-testid=tab-risk]').text()).toContain('1913');
    expect(notes.reduce((a, b) => a + b, 0)).toBe(5555);
    expect(cards.reduce((a, b) => a + b, 0)).toBe(2232);
    expect(notes.length + cards.length).toBeLessThanOrEqual(34);
    notes.length = cards.length = 0;
    batchResponse.mockClear();
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    await vi.waitFor(() => expect(page.find('[data-testid=health-progress]').exists()).toBe(false), { timeout: 5000 });
    expect(batchResponse.mock.calls.filter(([action]) => action === 'findNotes')).toHaveLength(3);
    expect(notes).toEqual([]);
    expect(cards).toEqual([]);
    expect(count.value).toBe(5555);
  }, 12000);

  test('on focus only reloads changed notes, while manual refresh rechecks everything', async () => {
    const reads: number[] = [];
    let edited = false;
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') {
        if (params.query.includes('rated:2')) return { result: [2, 4] };
        return { result: params.query.includes('tag:leech') ? [1, 2] : [1, 2, 3, 4] };
      }
      if (action === 'getMediaFilesNames') return { result: [] };
      if (action === 'notesInfo') {
        reads.push(...params.notes);
        return {
          result: params.notes.map((id: number) => ({
            noteId: id,
            modelName: 'Lapis',
            cards: [id],
            tags: id < 3 ? ['leech'] : [],
            fields: {
              Expression: { value: '語' + id },
              Sentence: { value: edited && id === 4 ? '新しい例文' : '例文' + id },
            },
          })),
        };
      }
      if (action === 'cardsInfo')
        return {
          result: params.cards.map((id: number) => ({
            cardId: id,
            note: id,
            lapses: 9,
            queue: 0,
            deckName: 'Mining',
          })),
        };
    });
    const count = ref<number | null>(null);
    const page = mountPage(count, 'cards');
    await flushPromises();
    expect(count.value).toBe(4);
    expect(reads.sort()).toEqual([1, 2, 3, 4]);
    reads.length = 0;
    edited = true;
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    expect(reads.sort()).toEqual([2, 4]);
    expect(page.get('[data-note="4"]').text()).toContain('新しい例文');
    expect(count.value).toBe(4);
    reads.length = 0;
    await page.get('header button').trigger('click');
    await flushPromises();
    expect(reads.sort()).toEqual([1, 2, 3, 4]);
  });

  test('keeps high lapses without the leech tag in their own queue', async () => {
    const item = makeLeechResponse().items[0]!;
    fetchMock.mockResolvedValue(
      makeLeechResponse({
        total: 3,
        items: [
          { ...item, lapses: 1 },
          { ...item, wordId: 501, ankiNoteId: 501, isLeech: false, lapses: 4 },
          { ...item, wordId: 502, ankiNoteId: 502, isLeech: false, lapses: 3 },
        ],
      }),
    );
    const page = mountPage();
    await flushPromises();
    expect(page.findAll('tbody tr')).toHaveLength(1);
    expect(page.find('[data-testid="leech-row-500"]').exists()).toBe(true);
    await page.get('[data-testid="tab-risk"]').trigger('click');
    expect(page.findAll('tbody tr')).toHaveLength(1);
    expect(page.find('[data-testid="leech-row-501"]').exists()).toBe(true);
  });

  test('uses the same table and rescue session for All cards, Leeches and Frequent lapses', async () => {
    const base = makeLeechResponse().items[0]!;
    fetchMock.mockResolvedValue(
      makeLeechResponse({
        total: 2,
        items: [base, { ...base, wordId: 501, ankiNoteId: 501, headword: '猫', isLeech: false, lapses: 4 }],
      }),
    );
    const page = mountPage();
    await flushPromises();
    expect(page.findAll('nav button').map((button) => button.attributes('data-testid'))).toEqual([
      'tab-cards',
      'tab-leeches',
      'tab-risk',
      'tab-issues',
      'tab-rescued',
      'tab-settings',
    ]);
    const headings = page.get('thead').text();
    expect(headings).toContain('mining.leeches.beforeLabel');
    expect(headings).toContain('mining.leeches.audio');
    expect(headings).toContain('cardHealth.checks');
    batchResponse.mockImplementation((action: string) => {
      if (action === 'findNotes') return { result: [999888, 502] };
      if (action === 'notesInfo')
        return {
          result: [999888, 502].map((noteId) => ({
            noteId,
            modelName: 'Lapis',
            fields: {
              Expression: { value: '勇気' },
              Sentence: { value: '勇気を出した。' },
              SentenceAudio: { value: '[sound:test.mp3]' },
              Picture: { value: '' },
            },
          })),
        };
    });
    await page.get('[data-testid=tab-cards]').trigger('click');
    await flushPromises();
    expect(page.findAll('table')).toHaveLength(1);
    expect(page.get('thead').findAll('th')).toHaveLength(7);
    expect(page.findAll('tbody tr')).toHaveLength(3);
    const leech = page.get('[data-note="999888"]');
    expect(headings).toContain('mining.leeches.minLapsesLabel');
    expect(headings).toContain('mining.leeches.last');
    expect(leech.get('td:nth-child(4)').text()).toContain('7');
    expect(leech.get('td:nth-child(6)').text()).not.toContain('vocabulary.wordsTable.leechBadge');
    expect(leech.text()).toContain('勇気を出した。');
    expect(leech.text()).toContain('cardHealth.image');
    expect(page.get('[data-note="501"] td:nth-child(4)').text()).toContain('4');
    expect(page.get('[data-note="501"] td:nth-child(6)').text()).toBe('—');
    expect(page.get('[data-testid=tab-cards]').text()).toContain('3');
    expect(page.find('thead select').exists()).toBe(false);
    const issues = page.get('[data-testid=tab-issues]');
    expect(issues.text()).toContain('2');
    await issues.trigger('click');
    expect(page.get('[data-testid=tab-cards]').text()).toContain('3');
    expect(page.find('[data-note="501"]').exists()).toBe(false);
    expect(page.get('[data-testid=issue-image]').text()).toContain('2');
    await page.get('[data-testid=tab-cards]').trigger('click');
    expect(page.findAll('tbody tr')).toHaveLength(3);
    expect(page.get('[data-note="502"]').text()).not.toContain('vocabulary.wordsTable.leechBadge');
    await page.get('[data-note="999888"] td:nth-child(2) button').trigger('click');
    await flushPromises();
    expect(page.find('[data-testid=health-preview]').exists()).toBe(true);
    await page.get('[data-testid=health-preview] header button').trigger('click');
    await page.get('[data-note="999888"] td:last-child button').trigger('click');
    await flushPromises();
    expect(page.get('[data-testid=leech-inspector]').text()).toContain('勇気');
    await page.get('button[aria-label="adminLayout.close"]').trigger('click');
    await page.get('[data-testid=tab-risk]').trigger('click');
    expect(page.get('thead').findAll('th')).toHaveLength(7);
    expect(page.findAll('tbody tr')).toHaveLength(1);
    expect(page.get('tbody tr').attributes('data-note')).toBe('501');
  });

  test('persists a bounded lapse threshold and refreshes the Anki query', async () => {
    const queries: string[] = [];
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') {
        queries.push(params.query);
        return { result: [] };
      }
    });
    const page = mountPage();
    try {
      await flushPromises();
      await page.get('[data-testid=tab-settings]').trigger('click');
      const input = page.get('[data-testid=minimum-lapses]');
      expect(queries.at(-1)).toContain('prop:lapses>=4');
      await input.setValue('51');
      expect(queries).toHaveLength(1);
      await input.setValue('8');
      await flushPromises();
      expect(queries.at(-1)).toContain('tag:leech OR prop:lapses>=8');
      page.unmount();
      const next = mountPage();
      await flushPromises();
      await next.get('[data-testid=tab-settings]').trigger('click');
      expect((next.get('[data-testid=minimum-lapses]').element as HTMLInputElement).value).toBe('8');
      expect(queries.at(-1)).toContain('prop:lapses>=8');
    } finally {
      localStorage.clear();
    }
  });

  test('falls back while permission is pending and releases the refresh button on timeout', async () => {
    vi.useFakeTimers();
    try {
      ankiConnectMock.mockReturnValueOnce(new Promise(() => {}));
      fetchMock.mockResolvedValue(makeLeechResponse());
      const wrapper = mountPage();
      await vi.advanceTimersByTimeAsync(1600);
      expect(wrapper.find('[data-testid="leech-row-500"]').exists()).toBe(true);
      await vi.advanceTimersByTimeAsync(2500);
      expect(wrapper.text()).toContain('mining.leeches.ankiOffline');
      expect(wrapper.get('header button').attributes('disabled')).toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a slow imported page cannot overwrite a newer live result', async () => {
    vi.useFakeTimers();
    try {
      let connect!: (permission: string) => void;
      let finishPage!: (page: ReturnType<typeof makeLeechResponse>) => void;
      ankiConnectMock.mockReturnValueOnce(
        new Promise((resolve) => {
          connect = resolve;
        }),
      );
      fetchMock.mockReturnValueOnce(
        new Promise((resolve) => {
          finishPage = resolve;
        }),
      );
      findNotes.mockReturnValue([]);
      const wrapper = mountPage();
      await vi.advanceTimersByTimeAsync(1600);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      connect('granted');
      await vi.advanceTimersByTimeAsync(1);
      expect(wrapper.find('[data-testid="leeches-empty"]').exists()).toBe(true);
      finishPage(makeLeechResponse());
      await vi.advanceTimersByTimeAsync(1);
      expect(wrapper.find('[data-testid="leeches-empty"]').exists()).toBe(true);
      expect(wrapper.find('[data-testid="leech-row-500"]').exists()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  test('offers retry if both Anki and the server stop answering', async () => {
    vi.useFakeTimers();
    try {
      ankiConnectMock.mockReturnValueOnce(new Promise(() => {}));
      fetchMock.mockReturnValueOnce(new Promise(() => {}));
      const wrapper = mountPage();
      await vi.advanceTimersByTimeAsync(14000);
      expect(wrapper.text()).toContain('mining.leeches.loadError');
      findNotes.mockReturnValue([]);
      await wrapper.get('button.mt-4').trigger('click');
      await vi.advanceTimersByTimeAsync(1);
      expect(wrapper.find('[data-testid="leeches-empty"]').exists()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test('discovers local notes before a click without any vocabulary import and restores a read-only summary', async () => {
    findNotes.mockReturnValue([999888]);
    fetchMock.mockImplementation(async (url: string) => (url.includes('/search?') ? { words: [] } : { clips: [] }));
    const wrapper = mountPage();
    await flushPromises();
    const row = wrapper.get('[data-testid="leech-row--999888"]');
    expect(row.text()).toContain('勇気');
    expect(row.text()).toContain('Mining');
    expect(row.text()).toContain('12');
    expect(fetchMock.mock.calls.some(([url]) => url === '/v1/user/vocabulary/leeches')).toBe(false);
    await row.trigger('click');
    await flushPromises();
    expect(ankiGetSnapshotMock).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('private sentence');
    expect(sessionStorage.getItem(sessionStorage.key(0)!)).not.toContain('private sentence');
    wrapper.unmount();

    ankiConnectMock.mockResolvedValue(null);
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/search?') ? { words: [] } : { clips: makeLeechResponse().items[0]!.clips },
    );
    const offline = mountPage();
    await flushPromises();
    expect(offline.text()).toContain('勇気');
    expect(offline.text()).toContain('mining.leeches.ankiOffline');
    expect(offline.text()).not.toContain('private sentence');
    await offline.get('[data-testid="leech-row--999888"]').trigger('click');
    await flushPromises();
    expect(offline.get('[data-testid="leech-new-card"]').text()).toContain('勇気を出して');
    expect(offline.get('[data-testid="leech-update-anki-btn"]').attributes('disabled')).toBeDefined();
  });

  test('loads the actual visible cards and dates before the rest of a cached collection', async () => {
    const ids = Array.from({ length: 55 }, (_, i) => i + 1);
    const batches: number[][] = [];
    let pause = false;
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') return { result: ids };
      if (action === 'getMediaFilesNames') return { result: [] };
      if (action === 'notesInfo') {
        batches.push(params.notes);
        const result = params.notes.map((id: number) => ({
          noteId: id,
          modelName: 'Lapis',
          cards: [id],
          tags: ['leech'],
          fields: {
            Expression: { value: '語' + id },
            Sentence: { value: '例文' + id },
            SentenceAudio: { value: '[sound:audio.mp3]' },
            Picture: { value: '<img src="pic.webp">' },
          },
        }));
        if (pause && batches.length > 1) return gate.then(() => ({ result }));
        return { result };
      }
      if (action === 'cardsInfo')
        return {
          result: params.cards.map((id: number) => ({
            cardId: id,
            note: id,
            lapses: id,
            queue: 0,
            deckName: 'Mining',
          })),
        };
      if (action === 'getReviewsOfCards')
        return {
          result: Object.fromEntries(params.cards.map((id: number) => [id, [{ type: 1, ease: 1, id: Date.now() }]])),
        };
    });
    const first = mountPage(undefined, 'cards');
    await flushPromises();
    first.unmount();
    batches.length = 0;
    pause = true;
    const page = mountPage(undefined, 'cards');
    await flushPromises();
    expect(batches[0]).toEqual(ids.slice(-20).reverse());
    expect(page.find('[data-testid=health-progress]').exists()).toBe(true);
    const top = page.get('[data-note="55"]');
    expect(top.text()).toContain('例文55');
    expect(top.get('td:nth-child(5)').text()).toContain('hoy');
    expect(top.find('img').exists()).toBe(true);
    expect(top.get('td:nth-child(3) button:last-child').attributes('disabled')).toBeUndefined();
    finish();
    await flushPromises();
    expect(batches.flat().sort((a, b) => a - b)).toEqual(ids);
    expect(top.get('td:nth-child(5)').text()).toContain('hoy');
  });

  test('restores the table, thumbnails and lapse dates in settings before Anki responds', async () => {
    const session = shallowRef<HealthSession | null>(null);
    const count = ref<number | null>(null);
    batchResponse.mockImplementation((action, params) => {
      if (action === 'findNotes') return { result: params.query.includes('tag:leech') ? [999888] : [999888, 2] };
      if (action === 'getMediaFilesNames') return { result: ['pic.webp', 'audio.mp3'] };
      if (action === 'cardsInfo')
        return {
          result: params.cards.map((cardId: number) => ({
            cardId,
            note: cardId === 111 ? 999888 : 2,
            lapses: cardId === 111 ? 12 : 0,
            deckName: 'Mining',
          })),
        };
      if (action === 'notesInfo')
        return {
          result: params.notes.map((id: number) => ({
            noteId: id,
            modelName: 'Lapis',
            cards: [id === 999888 ? 111 : 2],
            tags: id === 2 ? [] : ['leech'],
            fields: {
              Expression: { value: '語' + id },
              Sentence: { value: '例文' + id },
              SentenceAudio: { value: '[sound:audio.mp3]' },
              Picture: { value: '<img src="pic.webp">' },
            },
          })),
        };
    });
    const first = mountPage(count, 'cards', session);
    await flushPromises();
    expect(first.get('[data-note="999888"]').text()).toContain('hoy');
    expect(first.find('[data-note="999888"] img').exists()).toBe(true);
    first.unmount();
    ankiConnectMock.mockReturnValueOnce(new Promise(() => {}));
    batchResponse.mockClear();
    const page = mountPage(count, 'cards', session);
    await flushPromises();
    expect(batchResponse).not.toHaveBeenCalled();
    expect(page.get('[data-note="999888"]').text()).toContain('hoy');
    expect(page.find('[data-note="999888"] img').exists()).toBe(true);
    expect(page.get('[data-note="999888"]').text()).toContain('例文999888');
    expect(page.get('[data-note="2"]').text()).toContain('例文2');
    expect(page.find('[aria-busy=true]').exists()).toBe(false);
    expect(sessionStorage.getItem(sessionStorage.key(0)!)).not.toContain('例文');
    page.unmount();
  });

  test('cached rows resolve the dictionary but only request suggestions when the drawer opens', async () => {
    findNotes.mockReturnValue([999888]);
    fetchMock.mockImplementation(async (url: string) => (url.includes('/search?') ? { words: [] } : { clips: [] }));
    const first = mountPage();
    await flushPromises();
    first.unmount();
    const key = sessionStorage.key(0)!;
    const index = JSON.parse(sessionStorage.getItem(key)!);
    Object.assign(index.rows[0], { headword: '鼓動', reading: '鼓動[こどう]' });
    sessionStorage.setItem(key, JSON.stringify(index));
    findNotes.mockReturnValueOnce(new Promise(() => {}));
    fetchMock.mockClear();
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/search?')
        ? { words: [{ wordId: 10, headword: '鼓動', reading: 'こどう', gloss: 'heartbeat' }] }
        : { clips: makeLeechResponse().items[0]!.clips },
    );
    const page = mountPage();
    await flushPromises();
    const row = page.get('[data-testid="leech-row--999888"]');
    expect(row.text()).toContain('heartbeat');
    expect(row.text()).not.toContain('鼓動[こどう]');
    expect(row.attributes('aria-busy')).toBe('true');
    expect(row.get('td:nth-child(2)').find('.health-placeholder').exists()).toBe(true);
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/clips'))).toBe(false);
    await row.trigger('click');
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith(
      '/v1/user/vocabulary/leeches/clips',
      expect.objectContaining({ body: expect.objectContaining({ headword: '鼓動' }) }),
    );
    expect(page.text()).not.toContain('mining.leeches.findSentence');
    expect(page.text()).not.toContain('mining.leeches.desktopOfflineHint');
    expect(page.get('[data-testid="leech-old-card"]').text()).toContain('古い例文');
    expect(page.get('[data-testid="leech-update-anki-btn"]').attributes('disabled')).toBeDefined();
    page.unmount();
  });

  test('refreshes on focus and removes notes that no longer qualify', async () => {
    findNotes.mockReturnValueOnce([999888]).mockReturnValue([]);
    fetchMock.mockImplementation(async (url: string) => (url.includes('/search?') ? { words: [] } : { clips: [] }));
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.text()).toContain('勇気');
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    expect(wrapper.find('[data-testid="leeches-empty"]').exists()).toBe(true);
  });

  test('returning from Anki preserves unchecked fields in the open note', async () => {
    findNotes.mockReturnValue([999888]);
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/search?') ? { words: [] } : { clips: makeLeechResponse().items[0]!.clips },
    );
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-testid="leech-row--999888"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="leech-field-Sentence"]').trigger('change');
    window.dispatchEvent(new Event('focus'));
    await flushPromises();
    // One queue search per visit and a cheap change query on return.
    expect(findNotes).toHaveBeenCalledTimes(3);
    expect(wrapper.get('[data-testid="leech-new-card"]').text()).toContain('private sentence');
  });

  test('rescues and undoes a live note with no dictionary match', async () => {
    findNotes.mockReturnValue([999888]);
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/search?') ? { words: [] } : { clips: makeLeechResponse().items[0]!.clips },
    );
    const count = ref<number | null>(null);
    const wrapper = mountPage(count, 'cards');
    await flushPromises();
    expect(count.value).toBe(1);
    await wrapper.get('[data-testid="leech-row--999888"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="leech-update-anki-btn"]').trigger('click');
    await flushPromises();
    expect(ankiUpdateLeechNoteMock).toHaveBeenCalledWith(expect.objectContaining({ noteId: 999888 }));
    expect(count.value).toBe(1);
    await wrapper.get('[data-testid="tab-rescued"]').trigger('click');
    expect(wrapper.get('[data-testid="rescued-history"]').text()).toContain('勇気');
    await wrapper.get('[data-testid="rescued-history"] [data-testid="undo-rescue"]').trigger('click');
    await flushPromises();
    expect(count.value).toBe(1);
    expect(ankiRevertLeechNoteMock).toHaveBeenCalled();
    expect(findNotes).toHaveBeenCalledTimes(2);
  });

  test('an empty Anki result supersedes imported rows', async () => {
    findNotes.mockReturnValue([]);
    fetchMock.mockResolvedValue(makeLeechResponse());
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-testid="leeches-empty"]').exists()).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('shows onboarding CTA when no Anki vocabulary has been synced yet', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse({ total: 0, hasAnkiSource: false, items: [] }));

    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.find('[data-testid="leeches-no-anki"]').exists()).toBe(true);
  });

  async function openFreeCard(remaining = 1) {
    quotaMock.mockResolvedValue({ ...freeQuota, remaining });
    fetchMock.mockResolvedValue(makeLeechResponse());
    const wrapper = mountPage();
    await flushPromises();
    expect(quotaMock).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    return wrapper;
  }

  test('at the limit, only the drawer offers Plus and Enter cannot update Anki', async () => {
    const wrapper = await openFreeCard(0);
    expect(wrapper.get('[data-testid=rescue-plus]').attributes('href')).toBe('/es/plus#support');
    expect(wrapper.find('[data-testid=leech-update-anki-btn]').exists()).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flushPromises();
    expect(ankiUpdateLeechNoteMock).not.toHaveBeenCalled();
    expect(quotaMock).toHaveBeenCalledTimes(1);
  });

  test('checks the server before writing when another device spent the last rescue', async () => {
    const wrapper = await openFreeCard();
    quotaMock.mockResolvedValueOnce({ ...freeQuota, allowed: false, remaining: 0 });
    await wrapper.get('[data-testid=leech-update-anki-btn]').trigger('click');
    await flushPromises();
    expect(ankiUpdateLeechNoteMock).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid=rescue-plus]').exists()).toBe(true);
  });

  test('never writes on a quota timeout and cancels the same reservation', async () => {
    const wrapper = await openFreeCard();
    quotaMock.mockRejectedValueOnce(new Error('timeout'));
    await wrapper.get('[data-testid=leech-update-anki-btn]').trigger('click');
    await flushPromises();
    expect(ankiUpdateLeechNoteMock).not.toHaveBeenCalled();
    expect(quotaMock).toHaveBeenLastCalledWith({ action: 'release', id: quotaMock.mock.calls[1]?.[0].id });
  });

  test('returns a failed write and keeps undo free after the last successful rescue', async () => {
    const wrapper = await openFreeCard();
    quotaMock.mockResolvedValueOnce({ ...freeQuota, remaining: 0 });
    ankiUpdateLeechNoteMock.mockResolvedValueOnce(null);
    await wrapper.get('[data-testid=leech-update-anki-btn]').trigger('click');
    await flushPromises();
    const id = quotaMock.mock.calls[1]?.[0].id;
    expect(quotaMock).toHaveBeenLastCalledWith({ action: 'release', id });
    quotaMock.mockResolvedValue({ ...freeQuota, remaining: 0 });
    await wrapper.get('[data-testid=leech-update-anki-btn]').trigger('click');
    await flushPromises();
    expect(quotaMock).toHaveBeenLastCalledWith({ action: 'confirm', id: expect.any(String) });
    expect(quotaMock.mock.calls[3]?.[0].id).not.toBe(id);
    await wrapper.get('[data-testid=leech-undo-btn]').trigger('click');
    await flushPromises();
    expect(ankiRevertLeechNoteMock).toHaveBeenCalledTimes(1);
    expect(quotaMock).toHaveBeenCalledTimes(5);
    expect(wrapper.find('[data-testid=leeches-feed-end]').exists()).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    await flushPromises();
    expect(wrapper.find('[data-testid=rescue-plus]').exists()).toBe(true);
  });

  test('renders leech list, inspector, updates card in Anki, and offers 1-click Undo', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse());

    const wrapper = mountPage();
    await flushPromises();

    const row = wrapper.get('[data-testid="leech-row-500"]');
    expect(row.text()).toContain('Mining');
    expect(row.text()).toContain('hoy');
    expect(wrapper.find('[data-testid="leech-inspector"]').exists()).toBe(false);
    await row.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="leech-inspector"]').text()).toContain('勇気');
    expect(wrapper.find('[data-testid="leech-inspector"]').text()).toContain('古い例文');

    await wrapper.get('[data-testid="leech-update-anki-btn"]').trigger('click');
    await flushPromises();

    expect(ankiUpdateLeechNoteMock).toHaveBeenCalledWith(
      expect.objectContaining({
        noteId: 999888,
        wordId: 500,
        headword: '勇気',
        removeLeechTag: true,
        unsuspendCards: true,
      }),
    );
    expect(wrapper.find('[data-testid="leech-undo-banner"]').exists()).toBe(true);

    await wrapper.get('[data-testid="leech-undo-btn"]').trigger('click');
    await flushPromises();

    expect(ankiRevertLeechNoteMock).toHaveBeenCalled();
    expect(wrapper.find('[data-testid="leech-undo-banner"]').exists()).toBe(false);
  });

  test('shows the current Anki card next to the new one, keeping fields the reader unticks', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse());

    const wrapper = mountPage();
    await flushPromises();

    await wrapper.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="leech-old-card"]').text()).toContain('古い例文');
    expect(wrapper.get('[data-testid="leech-new-card"]').text()).toContain('勇気を出して');

    await wrapper.get('[data-testid="leech-field-Sentence"]').trigger('change');

    expect(wrapper.get('[data-testid="leech-new-card"]').text()).toContain('古い例文');
    expect(wrapper.get('[data-testid="leech-new-card"]').text()).not.toContain('勇気を出して');
  });

  test('advances after saving and undoes the previous edit without leaving the new word', async () => {
    const response = makeLeechResponse();
    const original = response.items[0]!;
    fetchMock.mockResolvedValue({
      ...response,
      total: 2,
      items: [original, { ...original, wordId: 501, headword: '今日', ankiNoteId: 999889 }],
    });
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="leech-update-anki-btn"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="leech-inspector"]').text()).toContain('今日');
    await wrapper.get('[data-testid="leech-undo-btn"]').trigger('click');
    await flushPromises();
    expect(ankiRevertLeechNoteMock).toHaveBeenCalledWith(expect.objectContaining({ noteId: 999888 }));
    expect(wrapper.get('[data-testid="leech-inspector"]').text()).toContain('今日');
    wrapper.unmount();
  });

  test('ArrowDown skips to the next word and ArrowUp goes back', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse());

    const wrapper = mountPage();
    await flushPromises();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(ankiUpdateLeechNoteMock).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    await flushPromises();

    expect(wrapper.find('[data-testid="leeches-feed-end"]').exists()).toBe(true);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    await flushPromises();

    expect(wrapper.find('[data-testid="leech-inspector"]').exists()).toBe(true);
    wrapper.unmount();
  });

  test('keeps the current word on write failure and the backup on failed undo', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse());
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    ankiUpdateLeechNoteMock.mockResolvedValueOnce(null);
    await wrapper.get('[data-testid="leech-update-anki-btn"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="leech-undo-btn"]').exists()).toBe(false);
    await wrapper.get('[data-testid="leech-update-anki-btn"]').trigger('click');
    await flushPromises();
    ankiRevertLeechNoteMock.mockResolvedValueOnce(false);
    await wrapper.get('[data-testid="leech-undo-btn"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="leech-undo-btn"]').exists()).toBe(true);
  });

  test('never substitutes suggested content for unavailable Anki fields', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse());
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('input[type="search"]').setValue('absent');
    expect(wrapper.find('[data-testid="leech-row-500"]').exists()).toBe(false);
    await wrapper.get('input[type="search"]').setValue('ゆうき');
    const row = wrapper.get('[data-testid="leech-row-500"]');
    expect(row.get('td:nth-child(2)').text()).toBe('—');
    expect(row.text()).not.toContain('勇気を出して');
    expect(row.text()).not.toContain('mining.leeches.suggestion');
    expect(row.find('img').exists()).toBe(false);
    expect(previewMock).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="leech-inspector"]').exists()).toBe(false);
  });

  test('uses inline playback in the drawer and stops it when the drawer closes', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse());
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    expect(previewMock).toHaveBeenCalledOnce();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    expect(previewMock).toHaveBeenCalledTimes(2);
    await wrapper.get('button[aria-label="adminLayout.close"]').trigger('click');
    expect(hidePlayerMock).toHaveBeenCalledOnce();
  });

  test('sorts by lapses regardless of suggestions and keeps manual search in the drawer', async () => {
    const response = makeLeechResponse();
    const item = response.items[0]!;
    fetchMock.mockResolvedValue({
      ...response,
      total: 2,
      items: [{ ...item, wordId: 501, ankiNoteId: 999889, headword: '今日', lapses: 20, clips: [] }, item],
    });
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('tbody tr').attributes('data-testid')).toBe('leech-row-501');
    const row = wrapper.get('[data-testid="leech-row-501"]');
    expect(row.find('a').exists()).toBe(false);
    await row.trigger('click');
    await flushPromises();
    const link = wrapper.get('[data-testid="leech-new-card"] a');
    expect(link.attributes('href')).toBe('/es/search/' + encodeURIComponent('今日'));
    expect(link.attributes('target')).toBe('_blank');
    expect(wrapper.find('[data-testid="leech-update-anki-btn"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="leech-old-card"]').exists()).toBe(true);
  });

  test('retries only a busy word and replaces the action with a playable suggestion', async () => {
    const response = makeLeechResponse();
    const item = response.items[0]!;
    fetchMock
      .mockResolvedValueOnce({
        ...response,
        busy: true,
        total: 2,
        items: [
          { ...item, busy: true, clips: [] },
          { ...item, wordId: 501, ankiNoteId: 999889, busy: false, clips: [] },
        ],
      })
      .mockResolvedValueOnce({ clips: item.clips, busy: false });
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('tbody a').exists()).toBe(false);
    await wrapper.get('[data-testid="leech-row-500"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-testid="leech-new-card"] button').trigger('click');
    await flushPromises();
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/v1/user/vocabulary/leeches/clips',
      expect.objectContaining({
        body: expect.objectContaining({ wordId: 500, excludeSegmentIds: [] }),
      }),
    );
    expect(wrapper.get('[data-testid="leech-row-500"]').text()).not.toContain('勇気を出して');
    const drawer = wrapper.get('[data-testid="leech-new-card"]');
    expect(drawer.text()).toContain('mining.leeches.suggestion');
    expect(drawer.text()).toContain('勇気を出して');
  });

  test('opens the drawer from Review and links to the rescued tab', async () => {
    fetchMock.mockResolvedValue(makeLeechResponse());
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('header').findAll('button')).toHaveLength(1);
    expect(wrapper.get('[data-testid=tab-rescued]').text()).toContain('mining.leeches.rescued');
    await wrapper.get('[data-testid="leech-row-500"] td:last-child button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="leech-inspector"]').exists()).toBe(true);
  });
});
