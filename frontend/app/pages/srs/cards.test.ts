// @vitest-environment happy-dom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { computed, reactive, ref } from 'vue';
import type { AnkiDeckView } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { createMemoryHistory, createRouter, RouterLink, useRoute, useRouter } from 'vue-router';
import { deckView, deckWith } from '../../../test/anki-deck-server';
import { importedByNuxt, studyComponents, studyStubs } from '../../../test/study-components';
import { studyI18n, studyI18nPlugin } from '../../../test/study-i18n';
import { reviewSchedule, studyCard, studyDeck, studySource, summary } from '../../../test/study-fixtures';
import * as cardActions from '~/composables/useCardActions';
import * as cardDecks from '~/composables/useCardDecks';
import * as cardDetails from '~/composables/useCardDetails';
import * as hoverIntent from '~/composables/useHoverIntent';
import * as longPress from '~/composables/useLongPress';
import * as phone from '~/composables/usePhone';
import type { SaidWordChange } from '~/utils/saidWords';
import { type CardStanding, isInAnki } from '~/utils/studyCards';
import { StudyOutbox } from '~/utils/studyQueue';

/** The deck that has one of their Anki in it. */
const THEIRS = deckWith(5);

vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: vi.fn(),
}));
vi.mock('~/utils/posthogClient', () => ({ posthog: { capture: vi.fn() } }));

const user = reactive({ userId: '7' as string | null, isLoggedIn: true, isAdmin: false });
importedByNuxt(cardActions, cardDecks, cardDetails, hoverIntent, longPress, phone);
vi.stubGlobal('definePageMeta', () => {});
vi.stubGlobal('useSeoMeta', () => {});
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({
  formatNumber: (value: number) => value.toLocaleString('en'),
  formatPercent: (value: number) => `${value * 100}%`,
  formatDate: () => '3 Dec 2026',
}));
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('useRoute', useRoute);
vi.stubGlobal('useRouter', useRouter);
vi.stubGlobal('userStore', () => user);
vi.stubGlobal('useStudySourceName', () => ({ sourceName: ({ list }: { list: string }) => `the list ${list}` }));
vi.stubGlobal('useDropdownState', () => ({ openDropdownId: ref(null), isTokenTooltipOpen: ref(false) }));
/** The line that says what was done, while it is there. */
let line: { message: string; undo?: () => unknown } | null;
vi.stubGlobal('useActionToast', () => (message: string, _: string, undo?: () => unknown) => {
  const own = { message, undo };
  line = own;
  return () => {
    if (line === own) line = null;
  };
});
const study = {
  load: vi.fn(),
  summary: computed(() => {
    const own = [
      studyDeck({ id: 3, name: 'Essentials', sources: [studySource({ id: 12, list: 'jlpt-n5' })] }),
      studyDeck({
        id: 2,
        name: 'Immersion',
        sources: [studySource({ id: 17, media: { publicId: 'suzume' } as never })],
      }),
    ];
    const theirs = ankiDecks.value.map(({ id }) =>
      studyDeck({ id: deckWith(id), name: 'Mining', anki: id, cards: 0, sources: [] }),
    );
    return summary({ decks: [...theirs, ...own] });
  }),
};
vi.stubGlobal('useStudy', () => study);
const ankiDecks = ref<AnkiDeckView[]>([]);
vi.stubGlobal('useRuntimeConfig', () => ({ public: { cardOrigin: 'https://cards.test' } }));
vi.stubGlobal('useSceneAudio', () => ({ playing: ref(false), play: vi.fn(), stop: vi.fn() }));
/** What the reader brought to My vocabulary from other apps; only asked for while they have no cards. */
const vocabulary = ref<{ counts: { known: number }; sources: Array<{ source: string; count: number }> } | null>(null);
const loadOverview = vi.fn();
vi.stubGlobal('useVocabulary', () => ({ overview: vocabulary, loadOverview }));
vi.stubGlobal('useAnkiDoor', () => ({ isSynced: computed(() => true), path: computed(() => '/srs#anki') }));

import Cards from './cards.vue';

/** The reader's cards on the server: `standing` is all an action changes here. */
let cards: Array<{ key: string; standing: CardStanding; deck?: number; markOnly?: boolean }>;
let asked: URLSearchParams[];
/** The cards that were read whole, in order. */
let read: string[];

const SPARROW = { wordId: 1373560, headword: '雀', reading: 'すずめ', gloss: 'sparrow' };
const SORRY = { wordId: 1295000, headword: '済みません', reading: 'すみません', gloss: 'excuse me' };
const LIVE = { wordId: 1334000, headword: '住む', reading: 'すむ', gloss: 'to live' };
const saidIn = (segmentId: number, ja: string, start: number) => ({
  segmentId,
  publicId: `s-${segmentId}`,
  start,
  ja,
  translation: 'Suzume!',
});
/** What our model changed in the words of a title, for admins. */
let said: SaidWordChange[];
let saidAsked: object[];
let broken: string;

const matching = (query: Record<string, unknown>) =>
  cards.filter(
    ({ key, standing, deck = 2 }) =>
      key.includes(String(query.q ?? '')) &&
      (query.deck === undefined || deck === Number(query.deck)) &&
      (query.filter ? standing === query.filter : standing !== 'removed' && standing !== 'next'),
  );

function serve(
  path: string,
  { query = {}, body = {} }: { query?: Record<string, unknown>; body?: Record<string, unknown> },
) {
  if (broken && path.endsWith(broken)) throw new Error('no connection');
  if (path === '/v1/admin/said-words') {
    saidAsked.push({ ...query, ...body });
    if (body.to) said = said.map((one) => (one.surface === 'すずめ' ? { ...one, now: SPARROW, byHand: true } : one));
    return {
      changes: said,
    };
  }
  if (path.endsWith('/cards/keys')) return { keys: matching(query).flatMap(({ key }) => (isInAnki(key) ? [] : [key])) };
  if (path.endsWith('/cards/detail')) {
    read.push(String(query.key));
    const card = cards.find(({ key }) => key === query.key);
    if (!card) throw Object.assign(new Error('gone'), { status: 404 });
    const { standing } = card;
    if (isInAnki(card.key)) {
      const word = { headword: card.key, reading: null, furigana: null, meaning: 'to eat' };
      const memory = { schedule: reviewSchedule(), recall: null, memory: null, position: null, reviews: [] };
      const facts = { ...memory, dueIn: 3, lapses: 0, addedAt: 0 };
      return { ...word, ...facts, key: card.key, standing, slipping: false, drawn: null, own: null };
    }
    return {
      card: studyCard(card.key, { deck: standing === 'next' || card.markOnly ? null : (card.deck ?? 2) }),
      standing,
      slipping: false,
      ...(standing === 'next'
        ? { dueIn: null, addedAt: null, addedFrom: null }
        : card.markOnly
          ? { dueIn: null, addedAt: 0, addedFrom: null }
          : { dueIn: 3, addedAt: 0, addedFrom: 'list' }),
      recall: null,
      memory: null,
      position: null,
      scenes: 3,
      reviews: [],
    };
  }
  if (path.endsWith('/study/cards') && body.word) {
    const { key, word } = body as { key: string; word: { wordId: number; reading: string } };
    const moved = `${word.wordId}:${word.reading}:reading`;
    cards = cards.map((card) => (card.key === key ? { ...card, key: moved } : card));
    return { key: moved };
  }
  if (path.endsWith('/cards/deck')) {
    const { deck, keys } = body as { deck: number; keys: string[] };
    const before = new Map<number, string[]>();
    for (const card of cards.filter(({ key, deck: was = 2 }) => keys.includes(key) && was !== deck)) {
      before.set(card.deck ?? 2, [...(before.get(card.deck ?? 2) ?? []), card.key]);
      card.deck = deck;
    }
    const parts = [...before].map(([from, some]) => ({ deck: from, keys: some }));
    return { cards: parts.reduce((sum, part) => sum + part.keys.length, 0), before: parts };
  }
  if (path.endsWith('/cards/actions')) {
    const { action, keys } = body as { action: string; keys: string[] };
    const touched = cards.filter(({ key }) => keys.includes(key));
    const paused = touched.filter(({ standing }) => standing === 'paused').map(({ key }) => key);
    const known = touched.filter(({ standing }) => standing === 'known').map(({ key }) => key);
    if (action === 'known' || action === 'ignore' || action === 'unmark') {
      // A word to come has no card, only a mark.
      for (const card of touched) card.standing = action === 'unmark' ? 'next' : 'known';
      return { cards: keys.length, undo: [], paused: [], known: [], ignored: [] };
    }
    const after: Record<string, CardStanding> = {
      suspend: 'paused',
      remove: 'removed',
      resume: 'young',
      restore: 'young',
    };
    for (const card of touched) card.standing = after[action] ?? card.standing;
    if (action === 'resume') cards = cards.filter((card) => !(card.markOnly && keys.includes(card.key)));
    return { cards: touched.length, undo: [], paused, known, ignored: [] };
  }
  asked.push(new URLSearchParams(query as Record<string, string>));
  const found = matching(query);
  const start = (Number(query.page ?? 1) - 1) * 50;
  const count = (standing: CardStanding) => cards.filter((card) => card.standing === standing).length;
  return {
    total: found.length,
    own: found.filter(({ key }) => !isInAnki(key)).length,
    counts: {
      all: cards.length - count('removed') - count('next'),
      due: 0,
      new: 0,
      learning: 0,
      young: count('young'),
      mature: count('mature'),
      known: count('known'),
      paused: count('paused'),
      next: count('next'),
      removed: count('removed'),
    },
    marks: { slipping: 2 },
    origins: { scene: 0, word: 0, list: cards.length, import: 0, anki: 0 },
    decks: [THEIRS, 0, 3].map((deck) => ({ deck, cards: cards.filter((card) => (card.deck ?? 0) === deck).length })),
    cards: found.slice(start, start + 50).map(({ key, standing, deck = 0 }) => ({
      key,
      headword: key,
      reading: null,
      furigana: null,
      meaning: 'to eat',
      standing,
      deck,
      slipping: false,
      lapses: 0,
      dueIn: standing === 'young' ? 3 : null,
    })),
  };
}

let page: VueWrapper;
const router = createRouter({
  history: createMemoryHistory(),
  routes: ['/srs', '/srs/cards', '/search/:word', '/tools/vocabulary'].map((path) => ({
    path,
    component: { template: '<i />' },
  })),
});
const at = (testId: string) => page.find(`[data-testid="${testId}"]`);
/** A mouse click, the `count`th in a row at the same place. */
const click = (testId: string, count = 1) =>
  at(testId).element.dispatchEvent(new MouseEvent('click', { detail: count, bubbles: true }));
const press = async (testId: string) => {
  await at(testId).trigger('click');
  await flushPromises();
};
const undo = async () => {
  await line?.undo?.();
  await flushPromises();
};
const rows = () => page.findAll('[data-testid="study-cards-list"] > li').length;
const query = () => router.currentRoute.value.query;
const dialog = () => page.find('[role="dialog"]');
/** The keyboard is at the list as a whole, from where it goes into it. */
const isAtList = () => document.activeElement === page.find('.cards-list').element;

async function visit(address: string) {
  await router.push(address);
  page = mount(Cards, {
    attachTo: document.body,
    global: {
      plugins: [router, studyI18nPlugin],
      components: studyComponents,
      stubs: {
        ...studyStubs,
        NuxtLink: RouterLink,
        StudyNav: true,
        StudyFilesComing: true,
        StudyAnkiCard: true,
        StudyCardsFace: {
          props: ['standing', 'deck'],
          template: '<p data-testid="study-card-state">{{ standing }} {{ deck }}</p>',
        },
        StudyEditCard: true,
        StudyCardsScenePicker: true,
        StudyCardsWordPicker: { name: 'StudyCardsWordPicker', props: ['move', 'about', 'card'], template: '<i />' },
      },
    },
  });
  await flushPromises();
}

beforeEach(() => {
  cards = Array.from({ length: 120 }, (_, i) => ({ key: `${i + 1}:かな:reading`, standing: 'young' }));
  asked = [];
  read = [];
  broken = '';
  line = null;
  user.userId = '7';
  user.isAdmin = false;
  saidAsked = [];
  const change = { isName: false, byHand: false };
  said = [
    {
      ...change,
      surface: 'すみません',
      before: LIVE,
      now: SORRY,
      sentences: [saidIn(1, 'すみません', 0)],
    },
    {
      ...change,
      surface: 'すずめ',
      before: SPARROW,
      now: null,
      isName: true,
      sentences: [saidIn(2, 'お母さんもすずめを', 5), saidIn(3, 'すずめ', 0)],
    },
  ];
  ankiDecks.value = [];
  vocabulary.value = null;
  loadOverview.mockClear();
  vi.stubGlobal('$fetch', async (path: string, options = {}) => serve(path, options));
});
afterEach(() => page.unmount());

describe('the list', () => {
  test('shows what its address asks for, a page at a time', async () => {
    await visit('/srs/cards?filter=young&sort=lapses&page=3');

    expect(rows()).toBe(20);
    expect(at('study-cards-range').text()).toBe('101–120 of 120');
    expect(at('study-card-101:かな:reading').text()).toContain('in 3 days');

    await press('study-cards-previous');
    expect(query()).toEqual({ filter: 'young', sort: 'lapses', page: '2' });
    expect(at('study-cards-range').text()).toBe('51–100 of 120');
    expect(isAtList()).toBe(true);
  });

  test('has what a review that was just left still had to send', async () => {
    const [act, key] = [{ clientId: 'a', reviewedAt: 1, action: 'suspend' as const }, '1:かな:reading'];
    new StudyOutbox(7).add({ ...act, key });
    await visit('/srs/cards?filter=paused');
    expect([rows(), at(`study-card-${key}`).exists()]).toEqual([1, true]);
  });

  test('a search goes to the address, with the kana it spells, and starts from the first page', async () => {
    await visit('/srs/cards?page=2');

    await at('study-cards-search').setValue('taberu ');
    await vi.waitFor(() => expect(query()).toEqual({ q: 'taberu' }));
    await flushPromises();

    expect(Object.fromEntries(asked.at(-1) ?? [])).toEqual({ q: 'taberu', kana: 'たべる', locale: 'en' });
    expect(at('study-cards-none').text()).toContain('No cards match');
    // A word they know has no card: it may be in My vocabulary.
    expect(at('study-cards-in-vocabulary').text()).toBe('Search My Vocabulary for “taberu”');
    expect(at('study-cards-in-vocabulary').attributes('href')).toBe('/tools/vocabulary?q=taberu&via=browse');

    await press('study-cards-show-all');
    expect(rows()).toBe(50);
    expect((at('study-cards-search').element as HTMLInputElement).value).toBe('');
  });

  test('what is typed while the address changes is not lost', async () => {
    await visit('/srs/cards');
    const box = at('study-cards-search');
    await box.setValue('た');
    const stop = router.afterEach(() => {
      stop();
      void box.setValue('たべ');
    });
    await vi.waitFor(() => expect(query()).toEqual({ q: 'たべ' }));

    expect((box.element as HTMLInputElement).value).toBe('たべ');
  });

  test('a reader without cards is told where they come from', async () => {
    cards = [];
    await visit('/srs/cards');

    expect(at('study-cards-empty').text()).toContain('You have no cards yet');
    expect(page.get('p[role="status"]').text()).toBe('You have no cards yet');
    expect(at('study-cards-search').exists()).toBe(false);
  });

  test('a reader without cards who knew words from other apps is told where those are, and can bring their Anki', async () => {
    cards = [];
    vocabulary.value = {
      counts: { known: 4120 },
      sources: [
        { source: 'anki', count: 4000 },
        { source: 'jpdb', count: 120 },
        { source: 'nadeshiko', count: 2 },
      ],
    };
    await visit('/srs/cards');

    expect(loadOverview).toHaveBeenCalled();
    expect(at('study-cards-brought').text()).toContain(
      'This is where the words you study in Learn show up. The 4,120 you already knew from Anki and other sources are in My Vocabulary.',
    );
    expect(at('study-cards-vocabulary').attributes('href')).toBe('/tools/vocabulary?via=browse');
    expect(at('study-cards-anki').text()).toBe('Review your Anki decks here');
    expect(at('study-cards-anki').attributes('href')).toBe('/srs#anki');
  });

  test.each([
    [[{ source: 'anki', count: 30 }], 'The 30 you already knew from Anki are in My Vocabulary.', true],
    [[{ source: 'jpdb', count: 30 }], 'The 30 you already knew are in My Vocabulary.', false],
  ])('what it says of them depends on where they come from (%j)', async (sources, said, anki) => {
    cards = [];
    vocabulary.value = { counts: { known: 30 }, sources };
    await visit('/srs/cards');
    expect(at('study-cards-brought').text()).toContain(said);
    expect(at('study-cards-anki').exists()).toBe(anki);
  });

  test('says nothing of My vocabulary to whoever has only their reviews, or cards already', async () => {
    cards = [];
    vocabulary.value = { counts: { known: 3 }, sources: [{ source: 'nadeshiko', count: 3 }] };
    await visit('/srs/cards');
    expect(at('study-cards-empty').exists()).toBe(true);
    expect(at('study-cards-brought').exists()).toBe(false);
    page.unmount();

    cards = [{ key: '1:かな:reading', standing: 'young' }];
    loadOverview.mockClear();
    await visit('/srs/cards');
    expect(loadOverview).not.toHaveBeenCalled();
  });

  test('one who took all of them out can still look for them', async () => {
    cards = cards.slice(0, 2).map(({ key }) => ({ key, standing: 'removed' }));
    await visit('/srs/cards');
    expect(at('study-cards-empty').exists()).toBe(false);
    await press('study-mark-removed');
    expect(query()).toEqual({ filter: 'removed' });
    expect(rows()).toBe(2);
  });

  test('has its shape until the cards come', async () => {
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    vi.stubGlobal('$fetch', async (path: string, options = {}) => held.then(() => serve(path, options)));
    await visit('/srs/cards');
    expect(at('study-cards-skeleton').attributes('aria-label')).toBe('Loading');
    answer();
    await flushPromises();
    expect([at('study-cards-skeleton').exists(), rows()]).toEqual([false, 50]);
  });

  test('when it can not be loaded, trying again brings it', async () => {
    broken = '/cards';
    await visit('/srs/cards');
    expect(page.find('[role="alert"]').text()).toContain(studyI18n.t('study.review.loadFailed'));

    broken = '';
    await page.find('[role="alert"] button').trigger('click');
    await flushPromises();
    expect(rows()).toBe(50);
  });

  test('the arrows go through it', async () => {
    await visit('/srs/cards');
    const down = (n: number, key: string) => at(`study-card-${n}:かな:reading`).trigger('keydown', { key });
    (at('study-card-1:かな:reading').element as HTMLElement).focus();
    await down(1, 'ArrowDown');
    await down(2, 'ArrowDown');
    await down(3, 'ArrowUp');
    expect((document.activeElement as HTMLElement).dataset.testid).toBe('study-card-2:かな:reading');
  });

  test('nothing of the reader stays on the screen after they sign out', async () => {
    await visit('/srs/cards');
    user.userId = null;
    await flushPromises();

    expect(rows()).toBe(0);
    expect(router.currentRoute.value.path).toBe('/srs');
  });
});

describe('what it is narrowed to', () => {
  test('is one state at a time, each with how many there are', async () => {
    cards[0] = { key: '1:かな:reading', standing: 'mature' };
    await visit('/srs/cards?page=2');
    expect(at('study-filter-all').attributes('aria-pressed')).toBe('true');
    expect(at('study-filter-young').text()).toMatch(/^Young\s*119$/);
    await press('study-filter-mature');
    expect(query()).toEqual({ filter: 'mature' });
    expect(rows()).toBe(1);
    expect(at('study-filter-mature').attributes('aria-pressed')).toBe('true');
  });

  test('has the words they knew already apart from the ones they learned', async () => {
    cards[0] = { key: '1:かな:reading', standing: 'mature' };
    cards[1] = { key: '2:かな:reading', standing: 'known' };
    await visit('/srs/cards');
    expect(at('study-filter-mature').text()).toMatch(/^Mature\s*1$/);
    expect(at('study-filter-known').text()).toMatch(/^Already knew\s*1$/);
    await press('study-filter-known');
    expect(query()).toEqual({ filter: 'known' });
    expect(rows()).toBe(1);
  });

  test('is also what the menu of filters says, in sight and one press from going away', async () => {
    await visit('/srs/cards?filter=young');
    // Only the places that some card came from.
    expect(at('study-from-list').exists()).toBe(true);
    expect(at('study-from-anki').exists()).toBe(false);
    await press('study-from-list');
    expect(query()).toEqual({ filter: 'young', from: 'list' });
    expect(at('study-without-list').text()).toBe(at('study-from-list').text());
    await press('study-without-list');
    expect(query()).toEqual({ filter: 'young' });
    await press('study-from-list');
    // The deleted ones are apart.
    await press('study-mark-removed');
    expect(query()).toEqual({ filter: 'removed' });
    await press('study-without-removed');
    expect(query()).toEqual({});
  });

  test('can be the leeches of any state, with a button in sight or in the menu of states', async () => {
    await visit('/srs/cards?filter=paused');
    const pressed = () => at('study-mark-slipping').attributes('aria-pressed');
    expect(at('study-mark-slipping').text()).toMatch(/^Leeches\s*2$/);
    expect(pressed()).toBe('false');
    await press('study-mark-slipping');
    expect(query()).toEqual({ filter: 'paused', mark: 'slipping' });
    expect(pressed()).toBe('true');
    expect(at('study-filter-paused').attributes('aria-pressed')).toBe('true');
    // On a phone the button is not there, and this is.
    expect(at('study-without-slipping').text()).toBe('Leeches');
    await press('study-filter-all');
    expect(query()).toEqual({ mark: 'slipping' });
    await press('study-mark-slipping');
    expect(query()).toEqual({});
    await press('study-state-slipping');
    expect(query()).toEqual({ mark: 'slipping' });
    await press('study-state-slipping');
    expect(query()).toEqual({});
  });

  test('can be the words of a source, by its name', async () => {
    await visit('/srs/cards?source=12');
    expect(at('study-without-source').text()).toBe('the list jlpt-n5');
    await press('study-without-source');
    expect(query()).toEqual({});
  });
});

describe('the words that our model changed', () => {
  test('are for admins only', async () => {
    await visit('/srs/cards?source=17&filter=changed');
    expect(saidAsked).toEqual([]);
    expect(at('study-filter-changed').exists()).toBe(false);
    expect(at('model-report').exists()).toBe(false);
    expect(at('study-cards-list').exists()).toBe(true);
  });

  test('are one more list of a title, and what is typed looks among them', async () => {
    user.isAdmin = true;
    await visit('/srs/cards?source=17');
    expect(saidAsked).toEqual([{ media: 'suzume', locale: 'en' }]);
    await press('study-filter-changed');
    expect(query()).toEqual({ source: '17', filter: 'changed' });
    expect(at('study-changed-すみません').text()).toMatch(/住む.*済みません/s);
    expect(at('study-changed-すずめ').text()).toContain('a name');
    expect(at('study-cards-sort').exists()).toBe(false);

    await at('study-cards-search').setValue('雀');
    await vi.waitFor(() => expect(query()).toEqual({ source: '17', filter: 'changed', q: '雀' }));
    expect(at('study-changed-すみません').exists()).toBe(false);

    await press('study-filter-all');
    expect(query()).toEqual({ source: '17', q: '雀' });
    expect(at('study-changed').exists()).toBe(false);
  });

  test('can go back to the one from before, in all their sentences', async () => {
    user.isAdmin = true;
    await visit('/srs/cards?source=17&filter=changed');
    await press('study-changed-すずめ');
    expect(
      at('study-changed')
        .findAll('mark')
        .map((mark) => mark.text()),
    ).toEqual(['すずめ', 'すずめ']);
    await press('study-changed-back');

    const places = [
      { segmentId: 2, start: 5 },
      { segmentId: 3, start: 0 },
    ];
    expect(saidAsked.at(-1)).toEqual({ media: 'suzume', locale: 'en', to: 'before', places });
    expect(at('study-changed-すずめ').text()).toContain('by hand');
  });

  test('can be given another word', async () => {
    user.isAdmin = true;
    said = said.map((one) => (one.surface === 'すみません' ? { ...one, surface: 'すみませんー' } : one));
    await visit('/srs/cards?source=17&filter=changed');
    await press('study-changed-すみませんー');
    await press('study-changed-other');
    const picker = page.findAllComponents({ name: 'StudyCardsWordPicker' }).find((one) => one.props('about'));
    expect(picker?.props('card').word.headword).toBe('すみません');
    await picker?.props('move')(LIVE);
    expect(saidAsked.at(-1)).toMatchObject({ to: LIVE.wordId, places: [{ segmentId: 1, start: 0 }] });
  });
});

describe('its order', () => {
  test('turns round when it is chosen again, in the menu and at the top of the columns', async () => {
    await visit('/srs/cards');
    await press('study-sort-lapses');
    expect(query()).toEqual({ sort: 'lapses' });
    await press('study-sort-lapses');
    expect(query()).toEqual({ sort: 'lapses', back: '1' });
    await press('study-by-reading');
    expect(query()).toEqual({ sort: 'reading' });
    await press('study-by-reading');
    expect(query()).toEqual({ sort: 'reading', back: '1' });
    await press('study-by-due');
    expect(query()).toEqual({});
  });
});

describe('the words of the deck of their Anki', () => {
  beforeEach(() => {
    ankiDecks.value = [deckView()];
    cards = [
      { key: 'anki:1', standing: 'young', deck: THEIRS },
      { key: '1:かな:reading', standing: 'young' },
      { key: 'anki:2', standing: 'young', deck: THEIRS },
    ];
  });

  test('are among the others, with a deck to look at only them', async () => {
    await visit('/srs/cards');
    expect(rows()).toBe(3);
    await at('study-cards-deck').setValue('Mining');
    await flushPromises();
    expect(query()).toEqual({ deck: String(THEIRS) });
    expect(asked.at(-1)?.get('deck')).toBe(String(THEIRS));
    expect(rows()).toBe(2);
    // There is nothing to pick on a page of them.
    expect(at('study-select-page').exists()).toBe(false);
    await at('study-cards-search').setValue('2');
    await vi.waitFor(() => expect(query()).toEqual({ q: '2', deck: String(THEIRS) }));
  });

  test('stay out of what is done to a selection', async () => {
    await visit('/srs/cards');
    await at('study-select-page').setValue(true);
    expect(at('study-cards-selected').text()).toBe('1 selected');
    // All that can be picked is.
    expect(at('study-select-all').exists()).toBe(false);
    expect((at('study-select-page').element as HTMLInputElement).checked).toBe(true);
  });

  test('open over the list, with the arrows between them and the rest', async () => {
    await visit('/srs/cards?card=anki:1');
    expect(at('study-card-in-anki-word').text()).toContain('anki:1');
    await press('study-card-next');
    expect(query()).toEqual({ card: '1:かな:reading' });
    expect(at('study-card-in-anki-word').exists()).toBe(false);
    expect(at('study-card-edit').exists()).toBe(true);
  });
});

describe('a selection', () => {
  test('kanji can be paused but cannot receive vocabulary marks', async () => {
    cards = [
      { key: 'kanji:雨:writing', standing: 'young' },
      { key: 'kanji:空:recognition', standing: 'next' },
    ];
    await visit('/srs/cards');
    await at('study-select-page').setValue(true);
    expect(at('study-cards-known').exists()).toBe(false);
    expect(at('study-cards-suspend').exists()).toBe(true);
    await press('study-select-none');
    await press('study-filter-next');
    expect(at('study-select-page').exists()).toBe(false);
    expect(rows()).toBe(1);
  });

  test('outlives the page, grows to everything, and one Undo takes back what was done to it', async () => {
    cards[0] = { key: '1:かな:reading', standing: 'paused' };
    await visit('/srs/cards');
    await at('study-select-2:かな:reading').setValue(true);
    await press('study-cards-next');
    await at('study-select-page').setValue(true);
    expect(at('study-cards-selected').text()).toBe('51 selected');

    await press('study-select-all');
    expect(at('study-cards-selected').text()).toBe('120 selected');

    await press('study-cards-suspend');
    expect(at('study-cards-selected').exists()).toBe(false);
    expect(line?.message).toBe('120 cards suspended');
    expect(cards.filter(({ standing }) => standing === 'paused')).toHaveLength(120);

    await undo();
    expect(cards.filter(({ standing }) => standing === 'paused').map(({ key }) => key)).toEqual(['1:かな:reading']);
    expect(line?.message).toBe('Undone');
  });

  test('is acted on once however often the button is pressed', async () => {
    await visit('/srs/cards');
    const requests = vi.fn(async (path: string, options = {}) => serve(path, options));
    vi.stubGlobal('$fetch', requests);
    await at('study-select-page').setValue(true);
    click('study-cards-suspend');
    click('study-cards-suspend');
    click('study-cards-suspend', 2);
    await flushPromises();
    expect(requests.mock.calls.filter(([path]) => path.endsWith('/actions'))).toHaveLength(1);
    expect(line?.message).toBe('50 cards suspended');
  });

  test('leaves the keyboard at the list', async () => {
    await visit('/srs/cards');
    await at('study-select-page').setValue(true);
    (at('study-cards-suspend').element as HTMLElement).focus();
    await press('study-cards-suspend');
    expect(isAtList()).toBe(true);

    await at('study-select-page').setValue(true);
    (at('study-select-none').element as HTMLElement).focus();
    await press('study-select-none');
    expect(at('study-cards-bar').exists()).toBe(false);
    expect(isAtList()).toBe(true);
  });

  test('goes away with another filter, and stays when what was asked could not be done', async () => {
    await visit('/srs/cards');
    await at('study-select-page').setValue(true);
    broken = '/cards/actions';
    await press('study-cards-remove');
    expect(at('study-cards-selected').text()).toBe('50 selected');
    expect(line).toBeNull();

    await press('study-filter-young');
    expect(at('study-cards-bar').exists()).toBe(false);
  });

  test('keeps what a request that failed left to do, and what was done can be taken back', async () => {
    cards = Array.from({ length: 1200 }, (_, i) => ({ key: `${i + 1}:かな:reading`, standing: 'young' }));
    await visit('/srs/cards');
    await at('study-select-page').setValue(true);
    await press('study-select-all');
    let requests = 0;
    vi.stubGlobal('$fetch', async (path: string, options = {}) => {
      if (path.endsWith('/cards/actions') && ++requests === 2) throw new Error('no connection');
      return serve(path, options);
    });
    await press('study-cards-suspend');
    expect(at('study-cards-selected').text()).toBe('700 selected');
    expect(line?.message).toBe('500 cards suspended');

    await undo();
    expect(cards.every(({ standing }) => standing === 'young')).toBe(true);
  });

  test('emptying the last page goes to the one before', async () => {
    await visit('/srs/cards?page=3');
    await at('study-select-page').setValue(true);
    await press('study-cards-remove');

    expect(query()).toEqual({ page: '2' });
    expect(at('study-cards-range').text()).toBe('51–100 of 100');
  });

  test('lets go of a card that was dealt with on its own, and follows one that got another word', async () => {
    await visit('/srs/cards');
    for (const n of [1, 2, 3]) await at(`study-select-${n}:かな:reading`).setValue(true);
    await press('study-card-1:かな:reading');
    await press('study-card-remove');
    expect(at('study-cards-selected').text()).toBe('2 selected');

    await router.replace('/srs/cards?card=2:かな:reading');
    await flushPromises();
    const word = { wordId: 500, headword: '仮名', reading: 'かな', gloss: 'kana' };
    await page.findComponent({ name: 'StudyCardsWordPicker' }).props('move')(word);
    await flushPromises();
    expect(query()).toEqual({ card: '500:かな:reading' });
    await press('study-cards-suspend');
    expect(cards.filter(({ standing }) => standing === 'paused').map(({ key }) => key)).toEqual([
      '500:かな:reading',
      '3:かな:reading',
    ]);
  });

  test('deleted cards can only be brought back', async () => {
    cards = cards.slice(0, 3).map(({ key }) => ({ key, standing: 'removed' }));
    await visit('/srs/cards?filter=removed');
    await at('study-select-page').setValue(true);

    expect(page.findAll('.cards-picked__action').map((button) => button.text())).toEqual(['Bring back']);
    expect(at('study-cards-more').exists()).toBe(false);
  });
});

describe('one card', () => {
  test('opens at its own address over the list, and leaves the list as it was', async () => {
    await visit('/srs/cards?filter=young&page=2');
    await press('study-card-51:かな:reading');

    expect(query()).toEqual({ filter: 'young', page: '2', card: '51:かな:reading' });
    expect(dialog().text()).toContain('51 of 120');
    expect(at('study-card-state').text()).toBe('young Immersion');
    expect(asked).toHaveLength(1);

    await press('study-window-close');
    expect(query()).toEqual({ filter: 'young', page: '2' });
    expect(dialog().exists()).toBe(false);
  });

  test('opens with what its row says, and the rest when it comes', async () => {
    await visit('/srs/cards');
    let answer = () => {};
    vi.stubGlobal('$fetch', async (path: string, options = {}) => {
      if (path.endsWith('/cards/detail')) await new Promise<void>((resolve) => (answer = resolve));
      return serve(path, options);
    });
    await press('study-card-2:かな:reading');
    expect(at('study-card-coming').text()).toBe('young');
    expect(dialog().text()).toContain('2 of 120');
    expect(at('study-card-suspend').exists()).toBe(false);

    answer();
    await flushPromises();
    expect(at('study-card-coming').exists()).toBe(false);
    expect(at('study-card-state').text()).toBe('young Immersion');
    expect(at('study-card-suspend').exists()).toBe(true);
  });

  test('is here before it is pressed when the pointer stays on its row, and is not read twice', async () => {
    await visit('/srs/cards');
    // One that the pointer only passes over is not.
    await at('study-card-4:かな:reading').trigger('pointerenter');
    await at('study-card-4:かな:reading').trigger('pointerleave');
    await at('study-card-2:かな:reading').trigger('pointerenter');
    await vi.waitFor(() => expect(read).toEqual(['2:かな:reading']));
    await flushPromises();

    const waits: boolean[] = [];
    const seen = new MutationObserver(() => waits.push(at('study-card-coming').exists()));
    seen.observe(document.body, { childList: true, subtree: true });
    await press('study-card-2:かな:reading');
    seen.disconnect();
    expect(at('study-card-state').text()).toBe('young Immersion');
    expect(waits).not.toContain(true);
    expect(read.filter((key) => key === '2:かな:reading')).toHaveLength(1);
  });

  test('has the ones around it read, for the arrows', async () => {
    await visit('/srs/cards?card=2:かな:reading');
    expect(read).toEqual(['2', '3', '4', '1'].map((n) => `${n}:かな:reading`));
    await press('study-card-next');
    expect(read.slice(4)).toEqual(['5:かな:reading']);
  });

  test('what is done to it shows in the card and in the list behind', async () => {
    await visit('/srs/cards?card=1:かな:reading');
    await press('study-card-suspend');

    expect(at('study-card-state').text()).toContain('paused');
    expect(at('study-card-resume').exists()).toBe(true);
    expect(line?.message).toBe('1 card suspended');
    expect(at('study-card-1:かな:reading').text()).toContain('Suspended');
  });

  test('its buttons wait until it was read again, and a double click presses only the first', async () => {
    await visit('/srs/cards?card=1:かな:reading');
    let answer = () => {};
    vi.stubGlobal('$fetch', async (path: string, options = {}) => {
      if (path.endsWith('/cards/detail')) await new Promise<void>((resolve) => (answer = resolve));
      return serve(path, options);
    });
    click('study-card-suspend');
    await flushPromises();
    expect(at('study-card-suspend').attributes('disabled')).toBeDefined();

    answer();
    await flushPromises();
    click('study-card-resume', 2);
    await flushPromises();
    expect(cards[0]?.standing).toBe('paused');
  });

  test('the ones before and after it in the list are one press away, or one key', async () => {
    cards = cards.slice(0, 3);
    await visit('/srs/cards');
    await press('study-card-2:かな:reading');
    await press('study-card-next');
    expect(query()).toEqual({ card: '3:かな:reading' });
    expect(at('study-card-next').attributes('disabled')).toBeDefined();
    for (const _ of [1, 2, 3]) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
      await flushPromises();
    }
    expect(query()).toEqual({ card: '1:かな:reading' });
    expect(at('study-card-previous').attributes('disabled')).toBeDefined();
    // Closing goes to the list, and not to the cards seen on the way.
    await press('study-window-close');
    expect(query()).toEqual({});
  });

  test('going on through them goes through the pages', async () => {
    await visit('/srs/cards?card=50:かな:reading');
    await press('study-card-next');
    expect(query()).toEqual({ page: '2', card: '51:かな:reading' });
    expect(dialog().text()).toContain('51 of 120');
    await press('study-card-previous');
    expect(query()).toEqual({ card: '50:かな:reading' });
    expect(at('study-cards-range').text()).toBe('1–50 of 120');
  });

  test('one that leaves the list stays open, between those that were around it', async () => {
    cards = cards.slice(0, 3);
    await visit('/srs/cards?filter=young&card=2:かな:reading');
    await press('study-card-suspend');
    expect(at('study-card-state').text()).toContain('paused');
    expect(dialog().text()).not.toContain(' of ');
    await press('study-card-next');
    expect(query()).toEqual({ filter: 'young', card: '3:かな:reading' });
  });

  test('one that is not there anymore says so', async () => {
    await visit('/srs/cards?card=999:x:reading');
    expect(dialog().text()).toContain('This card is not here anymore');
  });
});

describe('the decks', () => {
  beforeEach(() => {
    cards = cards.slice(0, 4).map((card, i) => ({ ...card, deck: i < 3 ? 3 : 2 }));
  });
  const deckOf = (key: string) => cards.find((card) => card.key === key)?.deck;

  test('can be chosen', async () => {
    await visit('/srs/cards');
    const choice = at('study-cards-deck');
    expect(choice.findAll('option').map((option) => option.text())).toEqual(['All decks', 'Essentials', 'Immersion']);
    await choice.setValue('Immersion');
    await flushPromises();
    expect(query()).toEqual({ deck: '2' });
    expect(rows()).toBe(1);
  });

  test('can be changed for many cards at once, and one Undo puts each back where it was', async () => {
    await visit('/srs/cards');
    await at('study-select-page').setValue(true);
    await press('study-cards-deck-change');
    await press('study-to-deck-2');
    expect(cards.map(({ deck }) => deck)).toEqual([2, 2, 2, 2]);
    expect(line?.message).toBe('3 cards are in Immersion now');
    expect(dialog().exists()).toBe(false);
    await undo();
    expect(cards.map(({ deck }) => deck)).toEqual([3, 3, 3, 2]);
  });

  test('can be changed for the card that is open', async () => {
    await visit('/srs/cards?card=1:かな:reading');
    expect(at('study-card-state').text()).toContain('Essentials');
    await press('study-card-deck');
    expect(at('study-to-deck-3').attributes('disabled')).toBeDefined();
    await press('study-to-deck-2');
    expect(deckOf('1:かな:reading')).toBe(2);
    expect(at('study-card-state').text()).toContain('Immersion');
  });
});

describe('the words to come', () => {
  beforeEach(() => {
    cards = cards.slice(0, 4).map((card, i) => ({ ...card, deck: 3, standing: i < 3 ? 'next' : 'young' }));
  });

  test('are one more list, in their own order, where the reader says which ones they know', async () => {
    await visit('/srs/cards?sort=lapses');
    expect(rows()).toBe(1);
    await press('study-filter-next');
    expect(rows()).toBe(3);
    expect(page.findAll('.card-row__place').map((place) => place.text())).toEqual(['1', '2', '3']);
    expect(at('study-cards-sort').exists()).toBe(false);
    expect(at('study-by-reading').element.tagName).toBe('SPAN');

    await at('study-select-page').setValue(true);
    expect(at('study-cards-suspend').exists()).toBe(false);
    expect(at('study-cards-deck-change').exists()).toBe(false);
    await press('study-cards-known');
    expect(line?.message).toBe('3 words marked as known');
    expect(rows()).toBe(0);
    await undo();
    expect(rows()).toBe(3);
  });

  test('open the card they will have, which closes when the word stops coming', async () => {
    const [first] = cards;
    await visit(`/srs/cards?filter=next&card=${first?.key}`);
    expect(at('study-card-state').text()).toBe('next Essentials');
    for (const id of ['facts', 'edit', 'scenes', 'suspend', 'remove', 'deck']) {
      expect(at(`study-card-${id}`).exists()).toBe(false);
    }
    await press('study-card-ignore');
    expect(query()).toEqual({ filter: 'next' });
    expect(rows()).toBe(2);
    expect(line?.message).toBe('1 word won’t come up');
  });

  test('are offered to a reader who has no cards yet', async () => {
    cards = cards.slice(0, 3);
    await visit('/srs/cards');
    expect(at('study-cards-show-next').text()).toBe('See the 3 words to come');
    await press('study-cards-show-next');
    expect(rows()).toBe(3);
  });

  test('opening a mark-only known word and resuming it closes the window cleanly', async () => {
    cards = [{ key: '9:かな:reading', standing: 'known', markOnly: true }];

    await visit('/srs/cards?filter=known&card=9:かな:reading');
    expect(at('study-card-resume').exists()).toBe(true);
    expect(at('study-card-edit').exists()).toBe(false);
    await press('study-card-resume');
    expect(query()).toEqual({ filter: 'known' });
    expect(rows()).toBe(0);
    expect(line?.message).toBe('1 card is back in your reviews');
  });
});
