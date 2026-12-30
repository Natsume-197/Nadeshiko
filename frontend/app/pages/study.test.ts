// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { reactive, type Ref, ref } from 'vue';
import type { AnkiDeckView } from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { AnkiKeptDeck } from '@brigadasos/nadeshiko-shared/ankiKept';
import { NOON, reviewSchedule, RULES, scene, settings, studyCard, studyDeck, summary } from '../../test/study-fixtures';
import { studyComponents, studyStubs } from '../../test/study-components';
import { studyI18n } from '../../test/study-i18n';
import { deckView, deckWith } from '../../test/anki-deck-server';
import EndScreen from '~/components/study/EndScreen.vue';
import GradeBar from '~/components/study/GradeBar.vue';
import RestScreen from '~/components/study/RestScreen.vue';
import SessionShell from '~/components/study/SessionShell.vue';
import SlippingHelp from '~/components/study/SlippingHelp.vue';
import { shareNotes, useAnkiDeckNews, useAnkiNotes } from '~/composables/useAnkiDeckNews';
import { useAnswerTimer } from '~/composables/useAnswerTimer';
import { useCatchUpPaces } from '~/composables/useCatchUpPaces';
import { useDragOrder } from '~/composables/useDragOrder';
import { useKeptShares } from '~/composables/useKeepDeck';
import { useOpenDecks } from '~/composables/useOpenDecks';
import { usePaceItems } from '~/composables/usePaceItems';
import { useReviewKeys } from '~/composables/useReviewKeys';
import { useSessionUndo } from '~/composables/useSessionUndo';
import { useStudy } from '~/composables/useStudy';
import { useStudyDecks } from '~/composables/useStudyDecks';
import { useStudyRounds } from '~/composables/useStudyRounds';
import { useStudySession } from '~/composables/useStudySession';
import type { StudyCard, StudySettings, StudySummary } from '~/utils/study';
import { keptFor } from '~/utils/studyOffline';

/** The study pages with their real state, buttons and texts; only the server and the card are doubles. */

const captured: Array<[string, unknown]> = [];
vi.mock('~/utils/posthogClient', () => ({
  posthog: { capture: (event: string, data: unknown) => void captured.push([event, data]) },
}));
vi.mock('~/utils/reportError', () => ({ reportError: vi.fn() }));
vi.mock('~/utils/studyOffline', async (original) => ({
  ...(await original<typeof import('~/utils/studyOffline')>()),
  keptFor: vi.fn(async () => null),
}));
vi.mock('~/stores/player', () => ({ usePlayerStore: () => ({ hidePlayer: vi.fn() }) }));

const account = reactive({ userId: '7' as string | null, isLoggedIn: true, getBasicInfo: vi.fn() });
const router = { push: vi.fn(), replace: vi.fn() };
const route = reactive({ query: {} as Record<string, string>, hash: '', path: '/study', fullPath: '/study/review' });
const audio = {
  playing: ref(false),
  sounding: ref<string | null>(null),
  failed: ref(false),
  play: vi.fn(),
  goOnWith: vi.fn(),
  stop: vi.fn(),
  preload: vi.fn(),
};
/** What was played, one thing after another. */
const played = (of: typeof audio.play = audio.play) => of.mock.calls.flatMap(([sounds]) => sounds ?? []);
const SCENE = 'https://cdn.test/scene-1.mp3';
const WORD = 'https://cdn.test/pitch/taberu-2.opus';
vi.stubGlobal('definePageMeta', () => {});
vi.stubGlobal('useSeoMeta', () => {});
vi.stubGlobal('userStore', () => account);
vi.stubGlobal('useRuntimeConfig', () => ({ public: { cardOrigin: '' } }));
vi.stubGlobal('useLeaveOnSignOut', useLeaveOnSignOut);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('useRouter', () => router);
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useLoginModal', () => ({ isLoginModalOpen: ref(false), openLoginModal: vi.fn() }));
vi.stubGlobal('useCardTemplates', () => ({ templateOf: (id?: string) => (id === 'nadeshiko' ? null : id) }));
vi.stubGlobal('useSceneAudio', () => audio);
const isAnyModalOpen = ref(false);
vi.stubGlobal('useModalState', () => ({ isAnyModalOpen }));
vi.stubGlobal('usePhone', () => ref(false));
const dropdown = ref<string | null>(null);
const wordCard = ref(false);
vi.stubGlobal('useDropdownState', () => ({
  openDropdownId: dropdown,
  isTokenTooltipOpen: wordCard,
  dismissTokenTooltips: () => {},
}));
vi.stubGlobal('useFormat', () => ({
  formatNumber: String,
  formatPercent: (part: number) => `${Math.round(part * 100)}%`,
}));
const practiseByEar = vi.fn(async () => 'You will hear it too');
vi.stubGlobal('useStudyWords', () => ({ practiseByEar }));
const said: string[] = [];
vi.stubGlobal('useActionToast', () => (message: string) => void said.push(message));
vi.stubGlobal('useDeckActions', () => ({}));
vi.stubGlobal('useOpenDecks', useOpenDecks);
vi.stubGlobal('useDragOrder', useDragOrder);
const newDeck = ref<object | null>(null);
vi.stubGlobal('useNewDeck', () => newDeck);
vi.stubGlobal('useMediaName', () => ({ mediaName: ({ nameEn }: { nameEn: string }) => nameEn }));
const states = new Map<string, Ref>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) states.set(key, ref(init()));
  return states.get(key);
});
let isLookedFor = () => false;
const noDeck = {
  isOffered: ref(false),
  state: ref(null),
  known: ref(null),
  decks: ref<AnkiDeckView[]>([]),
  kept: ref<AnkiKeptDeck[]>([]),
  asking: ref(false),
  unsent: ref(0),
  outside: () => 0,
  busy: ref(false),
  load: vi.fn(),
  lookWhile: (waits: () => boolean) => {
    isLookedFor = waits;
  },
  lookAtKept: vi.fn(),
};
vi.stubGlobal('useAnkiDeck', () => noDeck);
vi.stubGlobal('useAnkiOwn', () => ({ keepUp: async () => {} }));
vi.stubGlobal('useKnownAnkiDeck', () => noDeck);
vi.stubGlobal('useAnkiDeckNews', useAnkiDeckNews);
vi.stubGlobal('useAnkiNotes', useAnkiNotes);
vi.stubGlobal('shareNotes', shareNotes);
vi.stubGlobal('useKeptShares', useKeptShares);
vi.stubGlobal('useKeepDeck', vi.fn());
vi.stubGlobal('useStudyDecks', useStudyDecks);
vi.stubGlobal('useStudySession', useStudySession);
vi.stubGlobal('useSessionUndo', useSessionUndo);
vi.stubGlobal('useStudyRounds', useStudyRounds);
vi.stubGlobal('useCatchUpPaces', useCatchUpPaces);
vi.stubGlobal('usePaceItems', usePaceItems);
vi.stubGlobal('useStudy', useStudy);
const offline = { refresh: vi.fn(async (_seen?: string) => {}) };
vi.stubGlobal('useOfflineStudy', () => offline);
vi.stubGlobal('useReviewKeys', useReviewKeys);
vi.stubGlobal('useAnswerTimer', useAnswerTimer);

import ReviewPage from './study/review.vue';
import StudyPage from './study/index.vue';
import { useLeaveOnSignOut } from '~/composables/useLeaveOnSignOut';

let cards: StudyCard[];
let saved: StudySettings;
let numbers: StudySummary | ((settings: StudySettings) => StudySummary);
/** What a call answers with instead: a status, or after how long. */
let faults: Record<string, number>;
let delays: Record<string, number>;
let calls: string[];
/** What the rounds of the day have done, and what is left. */
let going: { times: number[]; left: number; last?: unknown };
/** The last thing sent with each call. */
let sent: Record<string, unknown>;

vi.stubGlobal('$fetch', async (url: string, { method = 'GET', body }: { method?: string; body?: unknown } = {}) => {
  const call = `${method} ${url.replace('/v1/user/study', '')}`;
  calls.push(call);
  sent[call] = body;
  if (delays[call]) await new Promise((resolve) => setTimeout(resolve, delays[call]));
  if (faults[call]) throw Object.assign(new Error('refused'), { status: faults[call] });
  if (call === 'POST /session') {
    const reply = {
      cards,
      done: going.times.length,
      more: 0,
      moreByKind: { fresh: 0, learning: 0, reviews: 0 },
      rooms: {},
      decks: [],
      load: [],
      settings: saved,
      rules: RULES,
      today: 20_522,
      now: Date.now(),
    };
    cards = [];
    return reply;
  }
  if (call.includes('/rounds')) {
    const { minutes = 0, ...asked } = (body ?? {}) as { minutes?: number };
    const from = Date.now();
    const plan = saved.options.rounds;
    if (call === 'POST /rounds')
      saved.options.rounds = { ...asked, from, until: from + minutes * 60_000, extra: null } as never;
    if (call === 'POST /rounds/more' && plan) plan.extra = { from, until: from + minutes * 60_000 };
    if (call === 'DELETE /rounds') saved.options.rounds = null;
    return { last: null, pace: 10, ...going, rounds: saved.options.rounds, now: Date.now() };
  }
  if (call === 'POST /reviews') return { results: [] };
  if (call === 'POST /scenes') return { scenes: [] };
  if (call === 'POST /more') return { settings: saved };
  if (call === 'POST /cards/actions') return { cards: 1, undo: [], paused: [], known: [] };
  if (call === 'PATCH /cards') return {};
  if (call === 'GET /catch-up') return { waiting: 480, usual: 31, choices: PACES };
  if (call === 'PATCH /settings') {
    const { options, ...rest } = body as Partial<StudySettings>;
    saved = { ...saved, ...rest, options: { ...saved.options, ...options } };
    return { settings: saved };
  }
  return { settings: saved, summary: typeof numbers === 'function' ? numbers(saved) : numbers };
});

/** 20 words a day, 30 or 50: done on 7 April, 24 March and 16 March. */
const PACES = [
  { perDay: 20, minutes: 3, doneBy: 20_550 },
  { perDay: 30, minutes: 4, doneBy: 20_536 },
  { perDay: 50, minutes: 7, doneBy: 20_528 },
];

const ScenePicker = {
  props: ['open'],
  emits: ['choose'],
  template: '<i v-if="open" data-testid="scenes" />',
};
const pages: Array<{ unmount: () => void }> = [];
function open(page: typeof ReviewPage | typeof StudyPage) {
  const wrapper = mount(page, {
    attachTo: document.body,
    global: {
      components: {
        ...studyComponents,
        StudyEndScreen: EndScreen,
        StudyGradeBar: GradeBar,
        StudyRestScreen: RestScreen,
        StudySessionShell: SessionShell,
        StudySlippingHelp: SlippingHelp,
      },
      stubs: {
        ...studyStubs,
        StudyReviewCard: {
          props: ['card'],
          emits: ['wordPlay'],
          template:
            '<article :data-scene="card.scene.segment.publicId" @click="$emit(\'wordPlay\')">{{ card.key }}</article>',
        },
        StudyCardsScenePicker: ScenePicker,
        StudyNav: true,
        StudyDecksAnkiNotes: true,
        StudyDecksDeckMenu: true,
        StudyDecksSource: true,
        StudyDecksWindows: true,
        StudyHomeCharts: true,
        StudyHomeFirstVisit: true,
        StudyBook: true,
        StudyAnkiCard: true,
        StudyFilesComing: true,
        StudyHomeWelcome: true,
        StudyTemplateCard: true,
        StudyEditCard: true,
        StudyShortcuts: true,
        LazySearchModalContext: true,
        LazyPlayerAudioPlayer: true,
        SearchDropdownItem: true,
        CommonConfirmModal: true,
      },
    },
  });
  pages.push(wrapper);
  return wrapper;
}
type Page = ReturnType<typeof open>;
const at = (page: Page, id: string) => page.find(`[data-testid="${id}"]`);
/** Languages put different kinds of space between a number and its unit. */
const read = (page: Page, id: string) => at(page, id).text().replace(/\s+/g, ' ');
/** The three numbers of the day, by kind: new, learning, to review. */
const numbersOf = (page: Page) => page.findAll('.today__kinds b').map((one) => Number(one.text()));
/** What is left, in the ring, and what stands beside it when those do not. */
const left = (page: Page) => read(page, 'study-day-left');
const says = (page: Page) => read(page, 'study-day-says');
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
async function press(key: string, ctrlKey = false) {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true, cancelable: true }));
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOON });
  localStorage.clear();
  states.clear();
  Object.assign(account, { userId: '7', isLoggedIn: true });
  account.getBasicInfo.mockReset();
  offline.refresh.mockClear();
  router.replace.mockReset();
  router.push.mockReset();
  route.query = {};
  route.hash = '';
  newDeck.value = null;
  noDeck.decks.value = [];
  cards = [];
  saved = settings();
  numbers = summary({ cards: 9 });
  faults = {};
  delays = {};
  going = { times: [], left: 0 };
  calls = [];
  sent = {};
  captured.length = 0;
  said.length = 0;
  isAnyModalOpen.value = false;
  audio.playing.value = false;
  for (const call of [audio.play, audio.goOnWith, audio.stop, audio.preload]) call.mockReset();
});
const closePages = () => {
  for (const page of pages.splice(0)) page.unmount();
};
afterEach(() => {
  closePages();
  vi.useRealTimers();
});

describe('a review', () => {
  const card = (n: number) => studyCard(`${n}:たべる:reading`, { schedule: reviewSchedule() });
  async function review(count: number) {
    cards = Array.from({ length: count }, (_, n) => card(n));
    const page = open(ReviewPage);
    await settle();
    return page;
  }
  const finished = () => captured.filter(([event]) => event === 'study_session_finished').map(([, data]) => data);

  test.each(['button', 'Ctrl+Z'])('%s returns to the question for another attempt', async (method) => {
    const page = await review(3);
    await press(' ');
    await press('2');
    expect(page.find('article').text()).toBe(card(1).key);
    if (method === 'button') {
      await at(page, 'study-undo').trigger('click');
      await settle();
    } else await press('z', true);
    expect(page.find('article').text()).toBe(card(0).key);
    expect(at(page, 'study-reveal').exists()).toBe(true);
    expect(at(page, 'study-answer-1').exists()).toBe(false);
    await press(' ');
    expect(at(page, 'study-answer-1').exists()).toBe(true);
    await press('1');
    expect(page.find('article').text()).toBe(card(1).key);
  });

  test('the wait on the buttons is counted from when the answer shows, after "Undo" too', async () => {
    const page = await review(3);
    await press(' ');
    expect(read(page, 'study-answer-1')).toBe("Didn't know10 min");
    await press('1');
    await press(' ');
    await settle(100_000);
    await press('u');
    expect(page.find('article').text()).toBe('0:たべる:reading');
    await press(' ');
    expect(read(page, 'study-answer-1')).toBe("Didn't know10 min");
  });

  test('that there are no other scenes is said only on the card that was asked about', async () => {
    const page = await review(3);
    delays['POST /scenes'] = 700;
    await press(' ');
    await press('s');
    await press('2');
    await settle(1_000);
    expect(page.find('article').text()).toBe('1:たべる:reading');
    expect(at(page, 'study-message').exists()).toBe(false);
    await press(' ');
    await press('s');
    await settle(1_000);
    expect(read(page, 'study-message')).toBe('There are no other scenes with this word');
  });

  test('by ear, the scene plays before the answer, whatever design the reader chose', async () => {
    saved = settings({ options: { ...saved.options, template: 'lapis' } });
    cards = [studyCard('1:たべる:listening', { byEar: true }), card(2)];
    const page = open(ReviewPage);
    await settle();
    expect(page.find('article').text()).toBe('1:たべる:listening');
    expect(played()).toEqual([SCENE]);
    await press('r');
    expect(played()).toEqual([SCENE, SCENE]);
    for (const key of [' ', '2']) await press(key);
    // The next one is read, so nothing is heard before its answer.
    audio.play.mockReset();
    await press('r');
    expect(page.find('article').exists()).toBe(false);
    expect(played()).toEqual([]);
  });

  test('what the reader wants to hear goes with each side', async () => {
    saved = settings({ options: { frontSound: 'word', backSound: 'both' } as never });
    await review(2);
    expect([played(), audio.goOnWith.mock.calls]).toEqual([[WORD], []]);
    expect(audio.preload).toHaveBeenLastCalledWith(expect.any(Array), { pictures: true, words: true, others: [] });
    await press(' ');
    // The word may still be sounding, so the scene comes after it.
    expect(audio.goOnWith.mock.calls).toEqual([[[WORD, SCENE]]]);
    await press('w');
    await press('r');
    expect(played()).toEqual([WORD, WORD, SCENE]);
  });

  test('the word on its key says nothing before the answer to whoever has it quiet', async () => {
    await review(1);
    for (const key of ['w', 'r']) await press(key);
    expect(played()).toEqual([]);
    await press(' ');
    expect(audio.goOnWith.mock.calls).toEqual([[[SCENE]]]);
    await press('w');
    expect(played()).toEqual([WORD]);
  });

  test('the answer shows by itself after the seconds the reader gives themselves', async () => {
    saved = settings({ options: { showAfter: 10 } as never });
    const page = await review(2);
    expect(at(page, 'study-timer').attributes('style')).toContain('10s');
    await settle(6_000);
    isAnyModalOpen.value = true;
    await settle(60_000);
    expect([at(page, 'study-reveal').exists(), at(page, 'study-timer').classes()]).toEqual([
      true,
      ['review__time', 'is-held'],
    ]);
    isAnyModalOpen.value = false;
    await settle(4_000);
    expect([at(page, 'study-answer-3').exists(), at(page, 'study-timer').exists()]).toEqual([true, false]);
    // A key that was meant for "Show answer".
    await press(' ');
    expect(at(page, 'study-answer-3').exists()).toBe(true);
    await settle(500);
    await press('2');
    // The next one has its whole time.
    await settle(9_000);
    expect(at(page, 'study-reveal').exists()).toBe(true);
    await settle(1_000);
    expect(at(page, 'study-answer-3').exists()).toBe(true);
  });

  test('for whoever wants it, a word whose answer shows by itself is failed, and “Undo” lets them say', async () => {
    saved = settings({ options: { showAfter: 10, failUnshown: true } as never });
    const page = await review(3);
    await settle(10_000);
    expect(at(page, 'study-answer-3').exists()).toBe(false);
    expect(read(page, 'study-answer-1')).toBe('Go onTime is up · 10 min');
    await settle(500);
    // Whatever they press.
    await press('2');
    expect([page.find('article').text(), at(page, 'study-reveal').exists()]).toEqual([card(1).key, true]);
    await press('u');
    await press(' ');
    expect(read(page, 'study-answer-1')).toBe("Didn't know10 min");
    expect(read(page, 'study-answer-3')).toMatch(/^Knew it\d+ days$/);
    await press('2');
    await settle(5_000);
    expect(sent['POST /reviews']).toMatchObject({ reviews: [{ rating: 3 }] });
  });

  test('a card that nobody answers is failed, and the session waits for somebody before the next', async () => {
    saved = settings({ options: { showAfter: 10, failAfter: 20 } as never });
    const page = await review(4);
    await settle(10_000);
    expect(at(page, 'study-timer').attributes('style')).toContain('20s');
    await settle(20_000);
    expect(page.find('article').text()).toBe(card(1).key);
    await settle(30_000);
    expect(page.find('article').exists()).toBe(false);
    expect(read(page, 'study-rest')).toContain('Are you still there?0 done, 4 to go');
    await settle(500);
    await at(page, 'study-rest-go-on').trigger('click');
    expect(page.find('article').text()).toBe(card(1).key);
  });

  test('a new word waits for the reader, with no clock to be seen', async () => {
    saved = settings({ options: { showAfter: 10, failUnshown: true, failAfter: 20 } as never });
    cards = [studyCard(card(0).key), card(1)];
    const page = open(ReviewPage);
    await settle();
    for (const side of ['study-reveal', 'study-answer-3']) {
      await settle(60_000);
      expect([at(page, side).exists(), at(page, 'study-timer').exists()]).toEqual([true, false]);
      await press(' ');
    }
  });

  test('something open over the card, or the help with a word, stops the clock', async () => {
    saved = settings({ options: { failAfter: 20 } as never });
    const page = await review(2);
    await press(' ');
    dropdown.value = 'nd-study-more';
    await settle(60_000);
    dropdown.value = null;
    wordCard.value = true;
    await settle(60_000);
    wordCard.value = false;
    await settle(19_000);
    expect(page.find('article').text()).toBe(card(0).key);
    await settle(1_000);
    expect(page.find('article').text()).toBe(card(1).key);
  });

  test('it stops for a break after the cards the reader wants, and goes on where it was', async () => {
    saved = settings({ options: { restEvery: 2 } as never });
    const page = await review(5);
    for (const key of [' ', '2', ' ', '2']) await press(key);
    expect(read(page, 'study-rest')).toContain('Time for a break2 done, 3 to go');
    await settle(1_000);
    await at(page, 'study-rest-go-on').trigger('click');
    expect(page.find('article').text()).toBe(card(2).key);
    for (const key of [' ', '2', ' ', '2']) await press(key);
    expect(read(page, 'study-rest')).toContain('4 done, 1 to go');
    // The last answer can be taken back from there.
    await press('u');
    expect(page.find('article').text()).toBe(card(3).key);
  });

  test('it looks as this device wants', async () => {
    localStorage.setItem('nd-study-view', JSON.stringify({ width: 'wide', compact: true, keys: false }));
    const page = await review(1);
    expect(at(page, 'study-review').classes()).toEqual(expect.arrayContaining(['width-wide', 'is-compact']));
    expect(page.find('kbd').exists()).toBe(false);
  });

  test('without that, the reader has all the time they want', async () => {
    const page = await review(1);
    await settle(600_000);
    expect([at(page, 'study-reveal').exists(), at(page, 'study-timer').exists()]).toEqual([true, false]);
  });

  test('the keys are the ones the reader has', async () => {
    saved = settings({ options: { keys: { again: 'j', good: 'l', later: '' } } as never });
    const page = await review(3);
    await press(' ');
    await press('l');
    expect(page.find('article').text()).toBe(card(1).key);
    calls = [];
    await press('-');
    expect(calls).not.toContain('POST /cards/actions');
    await press(' ');
    await press('j');
    expect(page.find('article').text()).toBe(card(2).key);
  });

  test('says how long it has lasted, only with a card in front, and nothing on the buttons, for who wants it so', async () => {
    saved = settings({ options: { clock: true, waits: false } as never });
    const page = await review(1);
    await settle(65_000);
    expect(at(page, 'study-clock').text()).toBe('1:05');
    await press(' ');
    expect(read(page, 'study-answer-3')).toBe('Knew it');
    await press('2');
    await settle(30_000);
    expect(at(page, 'study-clock').text()).toBe('1:05');
    saved = settings();
    expect(at(await review(1), 'study-clock').exists()).toBe(false);
  });

  test('a phone buzzes with each answer, for who wants it', async () => {
    const vibrate = vi.fn();
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    await review(1);
    for (const key of [' ', '2']) await press(key);
    expect(vibrate).not.toHaveBeenCalled();
    closePages();
    saved = settings({ options: { vibrate: true } as never });
    await review(2);
    for (const key of [' ', '1', ' ', '2']) await press(key);
    expect(vibrate.mock.calls).toEqual([[[20, 60, 20]], [20]]);
    Reflect.deleteProperty(navigator, 'vibrate');
  });

  test('of one deck asks for its cards only', async () => {
    route.query = { deck: '3' };
    cards = [studyCard(undefined, { source: 3 })];
    open(ReviewPage);
    await settle();
    expect(sent['POST /session']).toMatchObject({ deck: 3 });
    for (const key of [' ', '2']) await press(key);
    await settle(100);
    expect(sent['POST /reviews']).toMatchObject({ reviews: [{ source: 3 }] });
    expect(router.replace).toHaveBeenCalledWith('/study');
  });

  test('the word’s recording stops the scene', async () => {
    const page = await review(1);
    audio.stop.mockReset();
    await page.find('article').trigger('click');
    expect(audio.stop).toHaveBeenCalledTimes(1);
  });

  describe('at its end', () => {
    const answerOne = async () => {
      for (const key of [' ', '2']) await press(key);
    };

    test('leads straight to the start page, which has the numbers of now', async () => {
      const page = await review(2);
      numbers = summary({ cards: 12 });
      await answerOne();
      expect(router.replace).not.toHaveBeenCalled();
      await answerOne();
      expect(router.replace.mock.calls).toEqual([['/study']]);
      expect(at(page, 'study-end').exists()).toBe(false);
      delays['GET '] = 5_000;
      expect(says(open(StudyPage))).toBe('Nothing to study yet');
      expect(states.get('nd-study-summary')?.value).toMatchObject({ cards: 12 });
    });

    test('waits with what is not saved, and leaves once it is', async () => {
      const page = await review(1);
      faults['POST /reviews'] = 503;
      await answerOne();
      expect(at(page, 'study-end').text()).toContain('Done for today');
      expect(at(page, 'study-end').text()).toContain('1 answer not saved yet.');
      expect(router.replace).not.toHaveBeenCalled();
      faults = {};
      window.dispatchEvent(new Event('online'));
      await settle();
      expect(router.replace.mock.calls).toEqual([['/study']]);
    });

    test('counts each answer once, also when it is reached again after "Undo"', async () => {
      const page = await review(2);
      faults['POST /reviews'] = 503;
      for (const key of [' ', '2', ' ', '2']) await press(key);
      expect(at(page, 'study-end').exists()).toBe(true);
      expect(finished()).toEqual([{ answers: 2 }]);
      for (const key of ['u', ' ', '2']) await press(key);
      expect(at(page, 'study-end').exists()).toBe(true);
      expect(finished()).toEqual([{ answers: 2 }]);
      for (const key of ['u', ' ', '1', ' ', '2']) await press(key);
      expect(finished()).toEqual([{ answers: 2 }, { answers: 1 }]);
    });

    test('with nothing to do from the start, it leads there too and does not count as finished', async () => {
      await review(0);
      expect(router.replace).toHaveBeenCalledWith('/study');
      expect(finished()).toEqual([]);
    });

    test('says so when there should have been something, as going back would seem to do nothing', async () => {
      numbers = summary({ cards: 9, counts: { ...summary().counts, due: 4 } });
      expect(at(await review(0), 'study-end').text()).toContain('Nothing to review now');
      expect(router.replace).not.toHaveBeenCalled();
    });

    test('its last answer can be taken back from the start page, in the same session', async () => {
      route.query = { deck: '3' };
      route.fullPath = '/study/review?deck=3';
      await review(1);
      await answerOne();
      closePages();
      const page = open(StudyPage);
      await settle();
      expect(at(page, 'study-undo').text()).toBe('Undo');
      await press('u');
      const { reviews } = sent['POST /reviews'] as { reviews: Array<{ clientId: string }> };
      expect(sent['POST /undo']).toEqual({ clientId: reviews[0]?.clientId, reader: 7 });
      expect(router.push).toHaveBeenLastCalledWith('/study/review?deck=3');
      // Only the last one, and only once.
      expect(at(page, 'study-undo').exists()).toBe(false);
      route.fullPath = '/study/review';
    });

    test('that is forgotten when another review begins, and is of nobody else', async () => {
      await review(1);
      await answerOne();
      closePages();
      const page = open(StudyPage);
      await settle();
      account.userId = '8';
      await settle();
      expect(at(page, 'study-undo').exists()).toBe(false);
      account.userId = '7';
      await settle();
      expect(at(page, 'study-undo').exists()).toBe(true);
      await review(1);
      expect(at(page, 'study-undo').exists()).toBe(false);
    });
  });

  test('"-" leaves the word for tomorrow, on either side of the card, and "Undo" brings it back', async () => {
    const page = await review(3);
    await press('-');
    expect(sent['POST /cards/actions']).toEqual({ action: 'later', keys: [card(0).key], deck: 1, reader: 7 });
    expect(page.find('article').text()).toContain(card(1).key);
    expect(at(page, 'study-did').text()).toBe('食べる: back tomorrow');

    await press(' ');
    await press('-');
    expect(sent['POST /cards/actions']).toEqual({ action: 'later', keys: [card(1).key], deck: 1, reader: 7 });
    await press('u');
    expect(sent['POST /cards/actions']).toEqual({ action: 'today', keys: [card(1).key], reader: 7 });
    expect(page.find('article').text()).toContain(card(1).key);
  });

  test('a new word they know already is put away without looking at the answer', async () => {
    cards = [0, 1, 2].map((n) => studyCard(card(n).key));
    const page = open(ReviewPage);
    await settle();
    await at(page, 'study-known-already').trigger('click');
    await settle();
    expect(sent['POST /cards/actions']).toEqual({ action: 'known', keys: [card(0).key], deck: 1, reader: 7 });
    expect(page.find('article').text()).toContain(card(1).key);

    // After the answer it is with the rest of what can be done, and on its key.
    await press(' ');
    expect(at(page, 'study-known-already').exists()).toBe(false);
    await press('k');
    expect(sent['POST /cards/actions']).toEqual({ action: 'known', keys: [card(1).key], deck: 1, reader: 7 });
    expect(page.find('article').text()).toContain(card(2).key);
  });

  test('opened for tomorrow’s words asks for them', async () => {
    route.query = { ahead: '20522' };
    await review(1);
    expect(sent['POST /session']).toMatchObject({ ahead: 20_522, reader: 7 });
  });

  describe('of a word that keeps slipping away', () => {
    const shown = scene('scene-7');
    /** The sixth time it is forgotten, back on the table ten minutes later. */
    async function forgotten() {
      closePages();
      cards = [studyCard('1:たべる:reading', { schedule: reviewSchedule({ lapses: 5 }) })];
      const page = open(ReviewPage);
      await settle();
      await press(' ');
      expect(at(page, 'study-slipping').exists()).toBe(false);
      await press('1');
      await settle(100);
      expect(at(page, 'study-slipping').exists()).toBe(false);
      await press(' ');
      return page;
    }

    test('offers help under the answer, and "×" puts it away', async () => {
      const page = await forgotten();
      expect(at(page, 'study-slipping').text()).toContain('Leech: this word keeps slipping away');
      expect(at(page, 'study-answer-3').exists()).toBe(true);
      await at(page, 'study-slipping-close').trigger('click');
      expect(at(page, 'study-slipping').exists()).toBe(false);
      expect(page.find('article').exists()).toBe(true);
    });

    test('lets the reader always show one scene', async () => {
      const page = await forgotten();
      await at(page, 'study-slipping-scene').trigger('click');
      page.findComponent(ScenePicker).vm.$emit('choose', shown);
      await settle();
      expect(sent['PATCH /cards']).toEqual({
        key: '1:たべる:reading',
        segment: 'scene-7',
        pinned: true,
        deck: 1,
        reader: 7,
      });
      expect(page.find('article').attributes('data-scene')).toBe('scene-7');
      expect(at(page, 'study-message').text()).toBe('This scene from now on');
      expect(at(page, 'scenes').exists()).toBe(false);
      expect(at(page, 'study-slipping').exists()).toBe(false);
    });

    test('lets the reader pause it', async () => {
      const page = await forgotten();
      await at(page, 'study-slipping-pause').trigger('click');
      await settle();
      expect(sent['POST /cards/actions']).toEqual({
        action: 'suspend',
        keys: ['1:たべる:reading'],
        deck: 1,
        reader: 7,
      });
      expect(at(page, 'study-slipping').exists()).toBe(false);
    });

    test('is paused by itself for whoever wants that, which says so', async () => {
      saved = settings({ options: { slipPause: true } as never });
      cards = [studyCard('1:たべる:reading', { schedule: reviewSchedule({ lapses: 5 }) }), card(2)];
      const page = open(ReviewPage);
      await settle();
      for (const key of [' ', '1']) await press(key);
      expect(page.find('article').text()).toBe(card(2).key);
      expect(at(page, 'study-did').text()).toContain('食べる');
      await press('u');
      expect(page.find('article').text()).toBe('1:たべる:reading');
    });

    test('speaks of Anki only to whoever has used Card Health', async () => {
      expect(at(await forgotten(), 'study-slipping-anki').exists()).toBe(false);
      localStorage.setItem('nd-ch-visited', '1');
      expect(at(await forgotten(), 'study-slipping-anki').attributes('href')).toBe('/tools/card-health');
    });
  });

  test('with the cards of this device it uses our design, and offers nothing that needs the server', async () => {
    saved = settings({ options: { ...settings().options, template: 'kiku' } });
    cards = [card(0)];
    const online = open(ReviewPage);
    await settle();
    expect(online.find('study-template-card-stub').exists()).toBe(true);
    closePages();

    cards = [{ ...card(1), kept: true }];
    const page = open(ReviewPage);
    await settle();
    expect(page.find('study-template-card-stub').exists()).toBe(false);
    await press(' ');
    calls = [];
    for (const key of ['s', 'c', 'e', '-']) await press(key);
    expect(calls).toEqual([]);
    expect(at(page, 'study-edit-open').exists()).toBe(false);
    expect(page.find('article').text()).toBe('1:たべる:reading');
  });

  test('at its end the cards of this device are brought again', async () => {
    await review(1);
    await press(' ');
    expect(offline.refresh).not.toHaveBeenCalled();
    await press('2');
    await settle(3_000);
    expect(offline.refresh).toHaveBeenCalledTimes(1);
  });

  test('gives way to whoever signs in, here or in another tab', async () => {
    await review(2);
    await press(' ');
    faults['POST /reviews'] = 403;
    account.getBasicInfo.mockImplementation(() => {
      account.userId = '8';
    });
    await press('2');
    expect(router.replace).not.toHaveBeenCalled();
    await settle(2_000);
    expect(router.replace).toHaveBeenCalledWith('/study');
    expect(localStorage.length).toBe(1);
  });
});

describe('the start page', () => {
  const counts = summary().counts;
  /** They have studied before, unless a test says otherwise. */
  const numbersWith = (some: Partial<StudySummary>) =>
    summary({ cards: 9, since: 20_400, decks: [studyDeck()], ...some });
  async function start(some: Partial<StudySummary> = {}) {
    numbers = numbersWith(some);
    const page = open(StudyPage);
    await settle();
    await flushPromises();
    return page;
  }

  test('says what is left by kind, with the time it takes and what was done', async () => {
    const page = await start({
      counts: { ...counts, due: 30, learning: 4, later: 2, newLeft: 8, earLeft: 5 },
      minutes: 14.4,
      today: { answers: 24, words: 15, seconds: 372 },
    });
    // The ones whose minutes are not up yet are being learned too, and the new words by ear are new.
    expect(numbersOf(page)).toEqual([13, 6, 26]);
    expect(left(page)).toBe('45to do');
    expect(at(page, 'study-day-left').attributes('aria-label')).toBe('15 of 60 done');
    expect(read(page, 'study-day-figures')).toBe('13new32reviews14min');
    expect(read(page, 'study-day-studied')).toBe('Studied 24 cards in 6 minutes today (16s/card)');
    expect(at(page, 'study-start').attributes('href')).toBe('/study/review');
  });

  test('offers to start only when a session would show something', async () => {
    const page = await start({ counts: { ...counts, later: 3 }, nextDueAt: NOON + 60 * 60_000 });
    expect(at(page, 'study-start').exists()).toBe(false);
    expect(says(page)).toBe('Nothing right now3 words come back in 1 hour');
    expect(at(await start({ counts: { ...counts, later: 3 }, nextDueAt: NOON + 60_000 }), 'study-start').exists()).toBe(
      true,
    );
  });

  test('of who has never answered a card says only what their first words are', async () => {
    const page = await start({ since: null, counts: { ...counts, newLeft: 10 }, minutes: 5 });
    expect(says(page)).toBe('Your first 10 wordsAbout 5 min');
    expect(at(page, 'study-day-studied').exists()).toBe(false);
    expect(page.findComponent({ name: 'StudyHomeCharts' }).exists()).toBe(false);
  });

  test('with nothing left says what tomorrow brings, and lets them go on', async () => {
    const page = await start({ more: true, ahead: 34, tomorrow: { due: 3, fresh: 5 } });
    expect(numbersOf(page)).toEqual([]);
    expect(says(page)).toBe('All done8 tomorrow');
    await at(page, 'study-more-10').trigger('click');
    await settle();
    // Which deck brings them is for the server to say.
    expect(sent['POST /more']).toMatchObject({ count: 10, reader: 7 });
    expect(router.push).toHaveBeenLastCalledWith('/study/review');
    expect(at(page, 'study-ahead').text()).toBe('Go ahead with 34 words from tomorrow');
    await at(page, 'study-ahead').trigger('click');
    expect(router.push).toHaveBeenLastCalledWith('/study/review?ahead=20522');
  });

  test('offers no more than there is', async () => {
    const page = await start({ cards: 7, saved: 7 });
    for (const id of ['study-more-10', 'study-ahead', 'study-listen', 'study-day-more']) {
      expect([id, at(page, id).exists()]).toEqual([id, false]);
    }
  });

  test('says when answers are still on the device, and sends them once there is a connection', async () => {
    cards = [studyCard()];
    const review = open(ReviewPage);
    await settle();
    faults['POST /reviews'] = 503;
    await press(' ');
    await press('2');
    review.unmount();
    pages.splice(0);
    const page = await start({ counts: { ...counts, due: 1 } });
    expect(read(page, 'study-unsent')).toContain('1 answer not saved yet. It is kept on this device.');
    faults = {};
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(at(page, 'study-unsent').exists()).toBe(false);
  });

  test('says how many more can wait, for whoever has so many a day at most', async () => {
    const due = { ...counts, due: 50 };
    expect(read(await start({ counts: { ...due, canWait: 120 } }), 'study-day-note')).toBe('120 more can wait');
    expect(at(await start({ counts: due }), 'study-day-note').exists()).toBe(false);
  });

  test('says until when no new words come whatever else there is to say, but not while a deck brings some', async () => {
    const due = { ...counts, due: 200, canWait: 827 };
    const page = await start({ counts: due, newWait: 'day' });
    expect(read(page, 'study-day-note')).toBe('827 more can wait');
    expect(read(page, 'study-day-new-wait')).toBe(
      'No new words will be added until your due reviews fit within the daily limit',
    );
    const fewer = await start({ counts: due, newWait: 'fewer' });
    expect(read(fewer, 'study-day-new-wait')).toBe('No new words will be added until you have fewer due reviews');
    // With the reviews of today done, they still wait.
    const done = await start({ counts: { ...counts, canWait: 827 }, newWait: 'day' });
    expect(at(done, 'study-day-new-wait').exists()).toBe(true);

    const some = await start({ counts: { ...due, newLeft: 5 }, newWait: 'day' });
    expect(at(some, 'study-day-new-wait').exists()).toBe(false);
    expect(at(await start({ counts: due }), 'study-day-new-wait').exists()).toBe(false);
  });

  test('is of whoever is signed in', async () => {
    const page = await start({ counts: { ...counts, due: 4 } });
    expect(numbersOf(page)).toEqual([0, 0, 4]);
    numbers = numbersWith({ counts: { ...counts, due: 25 } });
    delays['GET '] = 500;
    account.userId = '8';
    await settle(100);
    expect(at(page, 'study-day').exists()).toBe(false);
    await settle(500);
    expect(numbersOf(page)).toEqual([0, 0, 25]);
  });

  test('a deck is studied by pressing it, or says that it is done', async () => {
    const today = { fresh: 8, learning: 3, due: 20, minutes: 6 };
    const page = await start({
      counts: { ...counts, due: 23, newLeft: 8 },
      decks: [studyDeck({ id: 3, name: 'Immersion', today }), studyDeck({ id: 2, name: 'JLPT' })],
    });
    const deck = (id: number) => at(page, `study-deck-${id}`);
    expect(
      deck(3)
        .findAll('.deck__count')
        .map((one) => one.text()),
    ).toEqual(['New: 8', 'Learning: 3', 'Review: 20']);
    expect(deck(3).get('[data-testid="study-deck-start"]').attributes('href')).toBe('/study/review?deck=3');
    await deck(2).get('[data-testid="study-deck-start"]').trigger('click');
    expect(said).toEqual(['JLPT is done for today']);
  });

  test('without a deck or a card it is what a first one can be made of', async () => {
    const page = await start({ cards: 0, decks: [], since: null });
    expect(page.findComponent({ name: 'StudyHomeFirstVisit' }).exists()).toBe(true);
    expect(at(page, 'study-decks').exists()).toBe(false);
  });
});

describe('the start page on a device that keeps cards', () => {
  beforeEach(() => vi.mocked(keptFor).mockResolvedValue('cards'));
  afterEach(() => vi.mocked(keptFor).mockResolvedValue(null));

  test('lets the reader review them without a connection, and goes back to normal with one', async () => {
    faults['GET '] = 503;
    const page = open(StudyPage);
    await settle(100);
    expect(page.text()).toContain('No connection. You can still review the cards saved on this device.');
    expect(at(page, 'study-start-offline').attributes('href')).toBe('/study/review');
    expect(offline.refresh).not.toHaveBeenCalled();

    faults = {};
    window.dispatchEvent(new Event('online'));
    await settle(100);
    expect(at(page, 'study-start-offline').exists()).toBe(false);
    expect(at(page, 'study-day').exists()).toBe(true);
  });

  test('says so when none of them waits for an answer', async () => {
    faults['GET '] = 503;
    vi.mocked(keptFor).mockResolvedValue('none');
    const page = open(StudyPage);
    await settle(100);
    expect(page.text()).toContain('No connection. This device has nothing left to review right now.');
    expect(at(page, 'study-start-offline').exists()).toBe(false);
  });

  test('offers them already while the server takes long', async () => {
    delays['GET '] = 9_000;
    const page = open(StudyPage);
    await settle(4_900);
    expect(at(page, 'study-start-offline').exists()).toBe(false);
    // The page has its shape from the start.
    expect(at(page, 'study-skeleton').attributes('aria-label')).toBe('Loading');
    await settle(200);
    expect(at(page, 'study-start-offline').exists()).toBe(true);
    expect(at(page, 'study-skeleton').exists()).toBe(false);
    await settle(5_000);
    expect([at(page, 'study-start-offline').exists(), at(page, 'study-day').exists()]).toEqual([false, true]);
  });

  test('brings them again with what the reader sees, so the same twice asks for nothing', async () => {
    open(StudyPage);
    await settle(100);
    open(StudyPage);
    await settle(100);
    numbers = summary({ cards: 10 });
    open(StudyPage);
    await settle(100);
    const [first, second, third] = offline.refresh.mock.calls.map(([seen]) => seen);
    expect(first).toBe(second);
    expect(third).not.toBe(first);
  });
});

describe('coming back to hundreds of reviews', () => {
  const words = (page: Page) => page.text().replace(/\s+/g, ' ');
  /** As the server counts them: all 480, or a day's part of them while the reader catches up. */
  const pile = ({ options }: StudySettings) => {
    const due = options.catchUp?.perDay ?? 480;
    return summary({
      cards: 900,
      since: 20_000,
      decks: [studyDeck()],
      more: true,
      counts: { ...summary().counts, due, canWait: 480 - due },
      behind: options.catchUp ? null : { waiting: 480 },
    });
  };
  async function comeBack(options: Partial<StudySettings['options']> = {}) {
    numbers = pile;
    saved = settings({ options: { ...saved.options, ...options } });
    const page = open(StudyPage);
    await settle();
    await flushPromises();
    return page;
  }

  test('they begin at their usual pace, and the total is not said', async () => {
    const page = await comeBack();
    expect(sent['PATCH /settings']).toEqual({ options: { catchUp: { perDay: 20, since: 20_522 } }, reader: 7 });
    expect(numbersOf(page)).toEqual([0, 0, 20]);
    expect(read(page, 'study-day-note')).toContain('Back to normal by April 7');
    expect(words(page)).not.toContain('480');
    // Nobody chose it.
    expect(captured).toEqual([]);
  });

  test('nothing is seen while the numbers of that pace are on their way', async () => {
    delays['GET /catch-up'] = 100;
    const page = await comeBack();
    delays['GET '] = 500;
    for (const wait of [50, 100, 400]) {
      expect([at(page, 'study-day').exists(), words(page).includes('480')]).toEqual([false, false]);
      await settle(wait);
    }
    await settle(100);
    expect(numbersOf(page)).toEqual([0, 0, 20]);
  });

  test('another pace, or everything at once, is behind the arrow on any day', async () => {
    const page = await comeBack({ catchUp: { perDay: 30, since: 20_510 } });
    expect(sent['PATCH /settings']).toBeUndefined();
    expect(read(page, 'study-day-note')).toContain('Back to normal by March 24');
    expect(at(page, 'study-pace-30').exists()).toBe(false);
    expect(read(page, 'study-pace-50')).toBe('50 cards a day');
    await at(page, 'study-pace-50').trigger('click');
    await settle();
    expect(numbersOf(page)).toEqual([0, 0, 50]);
    expect(captured).toContainEqual(['study_catch_up_chosen', { per_day: 50 }]);

    await at(page, 'study-everything').trigger('click');
    await settle();
    expect(sent['PATCH /settings']).toEqual({ options: { catchUp: null, everything: 20_522 }, reader: 7 });
    expect(numbersOf(page)).toEqual([0, 0, 480]);
    // And they can go back to a few.
    await at(page, 'study-pace-20').trigger('click');
    await settle();
    expect(numbersOf(page)).toEqual([0, 0, 20]);
  });

  test('without the paces, everything is there as on any day', async () => {
    faults['GET /catch-up'] = 503;
    const page = await comeBack();
    expect(numbersOf(page)).toEqual([0, 0, 480]);
    expect(at(page, 'study-start').exists()).toBe(true);
  });

  test('new words wait until they have caught up, and that day the page says so', async () => {
    const counts = { ...summary().counts, due: 3 };
    const done = { cards: 900, since: 20_000, decks: [studyDeck()] };
    numbers = summary(done);
    saved = settings({ options: { ...saved.options, catchUp: { perDay: 30, since: 20_522 }, caughtUp: 20_522 } });
    const during = open(StudyPage);
    await settle();
    expect(at(during, 'study-more-10').exists()).toBe(false);
    numbers = summary({ ...done, counts });
    const more = open(StudyPage);
    await settle();
    // They had caught up in the morning, and chose another pace.
    expect(read(more, 'study-day-note')).toContain('Back to normal by March 24');

    saved = settings({ options: { ...saved.options, catchUp: null, caughtUp: 20_522 } });
    const after = open(StudyPage);
    await settle();
    expect(read(after, 'study-day-note')).toBe('You have caught up');
    numbers = summary({ ...done, more: true });
    const over = open(StudyPage);
    await settle();
    expect(at(over, 'study-more-10').exists()).toBe(true);
  });
});

test('the menu of the bar edits and deletes the card, and leads to the keys and the settings', async () => {
  cards = [
    studyCard('0:たべる:reading', { schedule: reviewSchedule() }),
    studyCard('1:たべる:reading', { schedule: reviewSchedule() }),
  ];
  const page = open(ReviewPage);
  await settle();
  const inMenu = (id: string) => at(page, 'study-session-more').find(`[data-testid="${id}"]`);
  expect(inMenu('study-shortcuts').exists()).toBe(true);
  expect(inMenu('study-card-settings').exists()).toBe(true);
  // It would show the answer.
  expect(inMenu('study-edit-open').exists()).toBe(false);
  await press(' ');
  expect(inMenu('study-edit-open').exists()).toBe(true);
  await inMenu('study-remove').trigger('click');
  await settle();
  expect(page.find('article').text()).toBe('1:たべる:reading');
});

test('finishing early says how many are left, and after them the session is over', async () => {
  cards = Array.from({ length: 5 }, (_, n) => studyCard(`${n}:たべる:reading`, { schedule: reviewSchedule() }));
  const page = open(ReviewPage);
  await settle();
  // Nothing is begun yet.
  expect(at(page, 'study-wrap-up').attributes('disabled')).toBeDefined();
  await press(' ');
  await press('1');
  expect(at(page, 'study-wrap-up-left').exists()).toBe(false);
  await at(page, 'study-wrap-up').trigger('click');
  expect(read(page, 'study-wrap-up')).toBe('Bring all the cards back');
  expect(read(page, 'study-wrap-up-left')).toBe('2 left, then done');
  await press(' ');
  await press('2');
  expect(read(page, 'study-wrap-up-left')).toBe('1 left, then done');
  // The start page has the others.
  numbers = summary({ cards: 9, counts: { ...summary().counts, due: 3 } });
  await press(' ');
  await press('2');
  expect(router.replace).toHaveBeenCalledWith('/study');
});

test('the cards of their Anki count in the day, and in the deck that has them', async () => {
  noDeck.decks.value = [deckView({ counts: { due: 9, learning: 2, later: 1, fresh: 4, done: 0 }, minutes: 6 })];
  const decks = [
    studyDeck({ id: deckWith(5), name: 'Mining', anki: 5, cards: 0, sources: [] }),
    studyDeck({ id: 3, today: { fresh: 0, learning: 0, due: 5, minutes: 1 } }),
  ];
  numbers = summary({ cards: 9, since: 20_400, minutes: 1, counts: { ...summary().counts, due: 5 }, decks });
  const page = open(StudyPage);
  await settle();
  expect(left(page)).toBe('19to do');
  expect(numbersOf(page)).toEqual([4, 3, 12]);
  const ofDeck = (id: number) =>
    at(page, `study-deck-${id}`)
      .findAll('.deck__count')
      .map((one) => one.text());
  expect(ofDeck(deckWith(5))).toEqual(['New: 4', 'Learning: 3', 'Review: 7']);
  expect(ofDeck(3)).toEqual(['New: 0', 'Learning: 0', 'Review: 5']);
});

test('with nothing but decks of an Anki that has to come, the day has nothing, and the decks say why', async () => {
  noDeck.decks.value = [deckView({ status: 'asked', until: null })];
  numbers = summary({
    cards: 9,
    decks: [studyDeck({ id: deckWith(5), name: 'Mining', anki: 5, cards: 0, sources: [] })],
  });
  const page = open(StudyPage);
  await settle();
  expect(says(page)).toBe('Nothing right now');
  expect([at(page, 'study-day-left').exists(), at(page, 'study-start').exists()]).toEqual([false, false]);
  expect(page.find('study-decks-anki-notes-stub').exists()).toBe(true);
});

test('a deck of their Anki that is on its way is looked for, and with it all the numbers change', async () => {
  noDeck.decks.value = [deckView({ status: 'asked' })];
  numbers = summary({ cards: 9, decks: [studyDeck()] });
  open(StudyPage);
  await settle();
  expect(isLookedFor()).toBe(true);
  calls = [];
  noDeck.decks.value = [deckView()];
  await settle();
  expect(isLookedFor()).toBe(false);
  expect(calls).toContain('GET ');
});

test('the address can ask for a new deck of some kind, and is then as it was', async () => {
  route.hash = '#anki';
  open(StudyPage);
  await settle();
  expect(newDeck.value).toEqual({ way: 'anki' });
  expect(router.replace).toHaveBeenCalledExactlyOnceWith({ path: '/study', query: {} });
  // From a link on the page itself.
  newDeck.value = null;
  route.hash = '#list';
  await settle();
  expect(newDeck.value).toEqual({ way: 'list' });
  route.hash = '#other';
  account.isLoggedIn = false;
  await settle();
  route.hash = '#anki';
  await settle();
  expect(newDeck.value).toEqual({ way: 'list' });
});

describe('the day in rounds', () => {
  const HOUR = 3_600_000;
  const plan = (more = {}) => ({
    from: NOON,
    until: NOON + 4 * HOUR,
    every: 60,
    cards: null,
    late: 'spread',
    extra: null,
    ...more,
  });
  const inRounds = (times: number, left: number, more = {}) => {
    saved = settings({ options: { rounds: plan(more) } as never });
    going = { times: Array.from({ length: times }, (_, i) => NOON + i), left };
  };
  const waiting = (due: number) =>
    summary({ cards: 200, since: 20_400, decks: [studyDeck()], counts: { ...summary().counts, due } });
  async function start() {
    const page = open(StudyPage);
    await settle();
    return page;
  }

  test('is asked for only when there is one, and changes as the reader wants it', async () => {
    numbers = waiting(120);
    await start();
    expect(calls).not.toContain('GET /rounds');
    closePages();

    inRounds(0, 120);
    const page = await start();
    await at(page, 'study-rounds-change').trigger('click');
    await settle();
    expect(read(page, 'study-rounds-plan')).toContain('4 rounds of about 30 cards');
    expect(read(page, 'study-rounds-plan')).toContain('About 5 min each');

    await at(page, 'study-rounds-hours').setValue('2 hr');
    await at(page, 'study-rounds-every').setValue('30 min');
    await at(page, 'study-rounds-cards').get('input').setValue(100);
    await at(page, 'study-rounds-late').setValue('Add to the next one');
    expect(read(page, 'study-rounds-plan')).toContain('4 rounds of about 25 cards');
    await page.find('.rounds').trigger('submit');
    await settle();
    expect(sent['POST /rounds']).toEqual({ minutes: 120, every: 30, cards: 100, late: 'carry', reader: 7 });
    expect(page.find('[role="dialog"]').exists()).toBe(false);
    expect(left(page)).toBe('25to do');
    expect(says(page)).toMatch(/^Round 1 of 4, until \d+:30.*4 min$/);
  });

  test('says what is left of this round and until when, with what the ones before left', async () => {
    numbers = waiting(90);
    inRounds(10, 110);
    const page = await start();
    expect(left(page)).toBe('20to do');
    expect(says(page)).toMatch(/^Round 1 of 4, until \d+:00.*3 min$/);

    await settle(HOUR);
    expect(left(page)).toBe('37to do');
    expect(says(page)).toMatch(/^Round 2 of 4, until/);

    await at(page, 'study-rounds-stop').trigger('click');
    await settle();
    expect(calls).toContain('DELETE /rounds');
    expect(at(page, 'study-day-says').exists()).toBe(false);
    expect(left(page)).toBe('90to do');
  });

  test('a round that is done says when the next one opens, and lets them go on', async () => {
    numbers = waiting(90);
    inRounds(30, 90);
    const page = await start();
    // The ring has closed.
    expect(left(page)).toBe('');
    expect(says(page)).toMatch(/^Round 2 of 4 opens at \d+:00/);
    expect(read(page, 'study-start')).toBe('Go on now');
    expect(at(page, 'study-start').classes()).not.toContain('nd-btn-accent');
  });

  test('over with cards left, it can have more time', async () => {
    numbers = waiting(90);
    inRounds(30, 90);
    const page = open(StudyPage);
    await settle(4 * HOUR + 10_000);
    expect(left(page)).toBe('90to do');
    expect(read(page, 'study-day-note')).toContain('Time is up: 30 of 120 done.');
    await at(page, 'study-rounds-more-60').trigger('click');
    await settle();
    expect(sent['POST /rounds/more']).toEqual({ minutes: 60, reader: 7 });
    expect(says(page)).toMatch(/^Extra time, until/);
    expect(left(page)).toBe('90to do');
  });

  test('of another day, they are not there any more', async () => {
    numbers = waiting(90);
    inRounds(0, 90);
    delays['GET /rounds'] = 300;
    faults['GET /rounds'] = 500;
    const page = open(StudyPage);
    await settle(100);
    // Not the whole day first and a round of it a moment later.
    expect(at(page, 'study-day-left').exists()).toBe(false);
    await settle(300);
    expect(left(page)).toBe('90to do');
  });

  test('a review stops when the round is done, says when the next one opens, and can go on', async () => {
    inRounds(28, 92);
    cards = Array.from({ length: 92 }, (_, n) => studyCard(`${n}:たべる:reading`, { schedule: reviewSchedule() }));
    const page = open(ReviewPage);
    await settle();
    expect(read(page, 'study-round')).toBe('Round 1 of 4');
    expect(read(page, 'study-day-cards')).toBe('28 / 120');
    expect(page.findAll('[data-testid="study-round-end"]')).toHaveLength(3);
    const answerOne = async () => {
      await press(' ');
      await press('2');
    };
    await answerOne();
    expect(read(page, 'study-day-cards')).toBe('29 / 120');
    // Taken back, it does not count.
    await press('u');
    expect(read(page, 'study-day-cards')).toBe('28 / 120');
    await answerOne();
    await answerOne();
    expect(at(page, 'study-rest').text()).toContain('Round 1 of 4 done');
    expect(read(page, 'study-rest-round')).toMatch(/^The next one opens at \d+:00/);
    // One key too many does not begin the next one.
    expect(at(page, 'study-end-back').classes()).toContain('nd-btn-accent');
    expect(document.activeElement).not.toBe(at(page, 'study-rest-go-on').element);

    going = { times: Array.from({ length: 30 }, (_, i) => NOON + i), left: 90 };
    await settle(1_000);
    await at(page, 'study-rest-go-on').trigger('click');
    await settle();
    expect(at(page, 'study-rest').exists()).toBe(false);
    expect(at(page, 'study-round').exists()).toBe(false);
    await answerOne();
    expect(at(page, 'study-rest').exists()).toBe(false);
  });

  test('while it waits, a review says that the next round is open', async () => {
    inRounds(29, 91);
    cards = Array.from({ length: 4 }, (_, n) => studyCard(`${n}:たべる:reading`, { schedule: reviewSchedule() }));
    const page = open(ReviewPage);
    await settle();
    await press(' ');
    await press('2');
    expect(at(page, 'study-rest').text()).toContain('Round 1 of 4 done');
    await settle(HOUR);
    expect(at(page, 'study-rest').text()).toContain('Round 2 of 4 is open');
    expect(read(page, 'study-rest-round')).toBe('30 cards');
  });

  test('without an answer about them, a review goes on as always', async () => {
    inRounds(29, 91);
    faults['GET /rounds'] = 500;
    cards = Array.from({ length: 3 }, (_, n) => studyCard(`${n}:たべる:reading`, { schedule: reviewSchedule() }));
    const page = open(ReviewPage);
    await settle();
    expect(at(page, 'study-round').exists()).toBe(false);
    await press(' ');
    await press('2');
    expect(page.find('article').text()).toBe('1:たべる:reading');
  });
});
