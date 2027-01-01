// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { reactive, type Ref, ref } from 'vue';
import type { AnkiDeckView } from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { AnkiKeptDeck } from '@brigadasos/nadeshiko-shared/ankiKept';
import { estimateMinutes, USUAL_PACE } from '@brigadasos/nadeshiko-shared/studyPace';
import {
  DAY,
  NOON,
  reviewSchedule,
  RULES,
  scene,
  settings,
  studyCard,
  studyDeck,
  summary,
} from '../../test/study-fixtures';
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
import { useComingBack } from '~/composables/useComingBack';
import { useDragOrder } from '~/composables/useDragOrder';
import { useFirstCards } from '~/composables/useFirstCards';
import { useHomeBehind } from '~/composables/useHomeBehind';
import { useHoverIntent } from '~/composables/useHoverIntent';
import { useKeptShares } from '~/composables/useKeepDeck';
import { useLastHome } from '~/composables/useLastHome';
import { useOpenDecks } from '~/composables/useOpenDecks';
import { usePaceItems } from '~/composables/usePaceItems';
import { useReviewKeys } from '~/composables/useReviewKeys';
import { useSessionUndo } from '~/composables/useSessionUndo';
import { useStudy } from '~/composables/useStudy';
import { useStudyWaiting } from '~/composables/useStudyWaiting';
import { useStudyChoices } from '~/composables/useStudyChoices';
import { useStudyDecks } from '~/composables/useStudyDecks';
import { useKnownRounds, useStudyRounds } from '~/composables/useStudyRounds';
import { useStudySession } from '~/composables/useStudySession';
import type { StudyCard, StudySettings, StudySummary } from '~/utils/study';
import { studyChanged } from '~/utils/studyChanges';
import { answersOf, HOME_KEY } from '~/utils/studyDevice';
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
const firstSteps = vi.hoisted(() => ({ shown: true }));
vi.mock('~/utils/studyFirstSteps', () => ({
  get FIRST_STEPS_SHOWN() {
    return firstSteps.shown;
  },
}));
vi.mock('~/stores/player', () => ({ usePlayerStore: () => ({ hidePlayer: vi.fn() }) }));

const account = reactive({ userId: '7' as string | null, isLoggedIn: true, getBasicInfo: vi.fn() });
const router = { push: vi.fn(), replace: vi.fn() };
const route = reactive({ query: {} as Record<string, string>, hash: '', path: '/srs', fullPath: '/srs/learn' });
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
const site = { app: { buildId: 'one' }, public: { cardOrigin: '' } };
vi.stubGlobal('useRuntimeConfig', () => site);
vi.stubGlobal('useLeaveOnSignOut', useLeaveOnSignOut);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('useVocabulary', () => ({ loadOverview: vi.fn() }));
vi.stubGlobal('useRouter', () => router);
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useLoginModal', () => ({ isLoginModalOpen: ref(false), openLoginModal: vi.fn() }));
vi.stubGlobal('useCardTemplates', () => ({
  templateOf: (id?: string) => (id === 'nadeshiko' ? null : id),
  offered: ['kiku', 'lapis', 'senren'],
  folder: (id: string) => `https://cards.test/${id}/`,
}));
vi.stubGlobal('useStudyChoices', useStudyChoices);
vi.stubGlobal('useDaysAhead', () => new Map([[10, { day: { minutes: 12 } }]]));
vi.stubGlobal('useSceneAudio', () => audio);
const isAnyModalOpen = ref(false);
vi.stubGlobal('useModalState', () => ({ isAnyModalOpen }));
const isPhone = ref(false);
vi.stubGlobal('usePhone', () => isPhone);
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
vi.stubGlobal('useKnownRounds', useKnownRounds);
vi.stubGlobal('useCatchUpPaces', useCatchUpPaces);
vi.stubGlobal('usePaceItems', usePaceItems);
vi.stubGlobal('useStudy', useStudy);
vi.stubGlobal('useLastHome', useLastHome);
vi.stubGlobal('useHomeBehind', useHomeBehind);
vi.stubGlobal('useStudyWaiting', useStudyWaiting);
vi.stubGlobal('useComingBack', useComingBack);
vi.stubGlobal('useFirstCards', useFirstCards);
vi.stubGlobal('useHoverIntent', useHoverIntent);
/** What a page does as the reader leaves it, which the next one waits for. */
type Leave = (to: { path: string; fullPath: string }) => unknown;
let leaves: Leave[] = [];
vi.stubGlobal('onBeforeRouteLeave', (leave: Leave) => void leaves.push(leave));
const offline = { refresh: vi.fn(async (_seen?: string) => {}) };
vi.stubGlobal('useOfflineStudy', () => offline);
vi.stubGlobal('useReviewKeys', useReviewKeys);
vi.stubGlobal('useAnswerTimer', useAnswerTimer);

import ReviewPage from './srs/learn.vue';
import StudyPage from './srs/index.vue';
import { useLeaveOnSignOut } from '~/composables/useLeaveOnSignOut';

let cards: StudyCard[];
/** The ones that come after them. */
let more: number;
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
  const { home: withHome, ...asked } = (body ?? {}) as { home?: true };
  calls.push(call);
  sent[call] = body && asked;
  // What it knows when it is asked, however long it takes to say it.
  const known = numbers;
  if (delays[call]) await new Promise((resolve) => setTimeout(resolve, delays[call]));
  if (faults[call]) throw Object.assign(new Error('refused'), { status: faults[call] });
  const summary = typeof known === 'function' ? known(saved) : known;
  const home = { settings: saved, summary, calendar: null, anki: null };
  return { ...reply(call, body), ...(call === 'GET ' ? home : withHome && { home }) };
});
function reply(call: string, body: unknown): object {
  if (call === 'POST /session') {
    const dealt = {
      cards,
      done: going.times.length,
      more,
      moreByKind: { fresh: 0, learning: 0, reviews: more },
      rooms: {},
      decks: [],
      load: [],
      settings: saved,
      rules: RULES,
      today: 20_522,
      now: Date.now(),
    };
    cards = [];
    return dealt;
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
  if (call === 'GET /sample') return { card: studyCard('1:たべる:reading') };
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
  return {};
}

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
        StudySettingsSampleFrame: true,
        StudySettingsSampleSide: true,
        'i18n-t': true,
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
  more = 0;
  saved = settings();
  numbers = summary({ cards: 9 });
  faults = {};
  delays = {};
  going = { times: [], left: 0 };
  calls = [];
  sent = {};
  leaves = [];
  captured.length = 0;
  said.length = 0;
  isAnyModalOpen.value = false;
  audio.playing.value = false;
  for (const call of [audio.play, audio.goOnWith, audio.stop, audio.preload]) call.mockReset();
});
const closePages = () => {
  for (const page of pages.splice(0)) page.unmount();
  leaves = [];
};
/** From the page that is open to another one of the site: it hears of it first, as the router does it. Says how long (ms)
 * it held the next one back. */
async function go(fullPath: string): Promise<number> {
  const [path = ''] = fullPath.split('?');
  const from = Date.now();
  let isFree = false;
  void Promise.all(leaves.map((leave) => leave({ path, fullPath }))).then(() => {
    isFree = true;
  });
  await settle();
  while (!isFree) await settle(50);
  closePages();
  return Date.now() - from;
}
async function goHome(): Promise<Page> {
  await go('/srs');
  const page = open(StudyPage);
  await settle();
  return page;
}
afterEach(async () => {
  closePages();
  // What was on its way arrives, and has nothing to do with the next one.
  await settle(20_000);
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

  test('while more cards are on their way, the one just done stays in sight and out of reach', async () => {
    more = 1;
    const page = await review(1);
    [cards, more] = [[card(1)], 0];
    delays = { 'POST /session': 1_000 };
    await press(' ');
    await press('2');
    const now = () => [
      page.find('article').text(),
      at(page, 'study-between').exists(),
      page.findAll('[inert]').map((one) => one.classes()[0]),
    ];
    expect(now()).toEqual([card(0).key, true, ['review__body', 'review__grades']]);
    await press('k');
    await settle(1_000);
    expect(now()).toEqual([card(1).key, false, []]);
    expect(calls).not.toContain('POST /cards/actions');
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
    dropdown.value = 'nd-study-session';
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
    expect(router.replace).toHaveBeenCalledWith('/srs');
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
      expect(router.replace.mock.calls).toEqual([['/srs']]);
      expect(at(page, 'study-end').exists()).toBe(false);
      delays['GET '] = 5_000;
      expect(says(await goHome())).toBe('Nothing to study yet');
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
      expect(router.replace.mock.calls).toEqual([['/srs']]);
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
      expect(router.replace).toHaveBeenCalledWith('/srs');
      expect(finished()).toEqual([]);
    });

    test('says so when there should have been something, as going back would seem to do nothing', async () => {
      numbers = summary({ cards: 9, counts: { ...summary().counts, due: 4 } });
      expect(at(await review(0), 'study-end').text()).toContain('Nothing to review now');
      expect(router.replace).not.toHaveBeenCalled();
    });

    test('its last answer can be taken back from the start page, in the same session', async () => {
      route.query = { deck: '3' };
      route.fullPath = '/srs/learn?deck=3';
      await review(1);
      await answerOne();
      closePages();
      const page = open(StudyPage);
      await settle();
      expect(at(page, 'study-undo').text()).toBe('Undo');
      await press('u');
      const { reviews } = sent['POST /reviews'] as { reviews: Array<{ clientId: string }> };
      expect(sent['POST /undo']).toEqual({ clientId: reviews[0]?.clientId, reader: 7 });
      expect(router.push).toHaveBeenLastCalledWith('/srs/learn?deck=3');
      // Only the last one, and only once.
      expect(at(page, 'study-undo').exists()).toBe(false);
      route.fullPath = '/srs/learn';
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
    expect(page.find('article').text()).toContain(card(1).key);
    expect(at(page, 'study-did').text()).toBe('食べる: back tomorrow');
    await settle(1_500);
    expect(sent['POST /cards/actions']).toMatchObject({ action: 'later', keys: [card(0).key], at: NOON, reader: 7 });

    await press(' ');
    await press('-');
    await settle(1_500);
    expect(sent['POST /cards/actions']).toMatchObject({ action: 'later', keys: [card(1).key] });
    await press('u');
    expect(page.find('article').text()).toContain(card(1).key);
    await settle(1_500);
    expect(sent['POST /cards/actions']).toMatchObject({ action: 'today', keys: [card(1).key] });
  });

  test('a new word they know already is put away without looking at the answer', async () => {
    cards = [0, 1, 2].map((n) => studyCard(card(n).key));
    const page = open(ReviewPage);
    await settle();
    await at(page, 'study-known').trigger('click');
    expect(page.find('article').text()).toContain(card(1).key);

    // What asks for the answer first comes with it, in the same menu.
    const withAnswer = () => ['another-scene', 'context', 'open-word'].map((id) => at(page, `study-${id}`).exists());
    expect(withAnswer()).toEqual([false, false, false]);
    await press(' ');
    expect(withAnswer()).toEqual([true, true, true]);
    expect(page.find('.review__tools').exists()).toBe(false);
    await press('k');
    expect(page.find('article').text()).toContain(card(2).key);
    await settle(1_500);
    const known = [card(0).key, card(1).key];
    expect(sent['POST /cards/actions']).toEqual({ action: 'known', keys: known, deck: 1, reader: 7 });
  });

  test('a word they do not want is ignored from the menu, and "Undo" brings it back', async () => {
    const page = await review(3);
    await at(page, 'study-ignore').trigger('click');
    expect(page.find('article').text()).toContain(card(1).key);
    expect(at(page, 'study-did').text()).toBe('食べる: ignored');
    await settle(1_500);
    expect(sent['POST /cards/actions']).toEqual({ action: 'ignore', keys: [card(0).key], deck: 1, reader: 7 });

    await press('u');
    expect(page.find('article').text()).toContain(card(0).key);
    await settle(1_500);
    expect(sent['POST /cards/actions']).toEqual({ action: 'unmark', keys: [card(0).key], reader: 7 });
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

  test('after it the cards of this device are brought again, only once', async () => {
    await review(1);
    for (const key of [' ', '2']) await press(key);
    await settle(3_000);
    expect(offline.refresh).not.toHaveBeenCalled();
    await goHome();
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
    expect(router.replace).toHaveBeenCalledWith('/srs');
    expect(Object.keys(localStorage).filter((key) => key.startsWith(answersOf(7)))).toHaveLength(1);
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
      counts: { ...counts, due: 30, learning: 4, later: 2, newLeft: 13 },
      minutes: 14.4,
      today: { answers: 24, words: 15, seconds: 372 },
    });
    // The ones whose minutes are not up yet are being learned too.
    expect(numbersOf(page)).toEqual([13, 6, 26]);
    expect(left(page)).toBe('45to do');
    expect(at(page, 'study-day-left').attributes('aria-label')).toBe('15 of 60 done');
    expect(read(page, 'study-day-figures')).toBe('13new32reviews14min');
    expect(read(page, 'study-day-studied')).toBe('Studied 24 cards in 6 minutes today (16s/card)');
    expect(at(page, 'study-start').attributes('href')).toBe('/srs/learn');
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

  describe('has the first cards of a review here before it begins', () => {
    const asked = () => calls.filter((call) => call === 'POST /session').length;
    beforeEach(() => {
      cards = [studyCard('1:たべる:reading', { schedule: reviewSchedule() })];
    });

    test('so the first one shows at once', async () => {
      await start({ counts: { ...counts, due: 1 } });
      expect(asked()).toBe(1);
      await go('/srs/learn');
      delays['POST /session'] = 1_000;
      const review = open(ReviewPage);
      await settle();
      expect([review.find('article').text(), asked()]).toEqual(['1:たべる:reading', 1]);
    });

    test('but not with nothing to study, nor for who has never begun', async () => {
      await start();
      saved = settings({ started: false });
      await start({ counts: { ...counts, newLeft: 5 } });
      expect(asked()).toBe(0);
    });

    test('and those of a deck as soon as the pointer stays on it', async () => {
      const page = await start({
        counts: { ...counts, due: 1 },
        decks: [studyDeck({ today: { fresh: 0, learning: 0, due: 1, minutes: 1 } })],
      });
      await at(page, 'study-deck-start').trigger('pointerenter');
      expect(sent['POST /session']).not.toHaveProperty('deck', 1);
      await settle(65);
      expect(sent['POST /session']).toHaveProperty('deck', 1);
      await at(page, 'study-start').trigger('focus');
      await settle(65);
      expect(asked()).toBe(2);
    });
  });

  test('with nothing left says what tomorrow brings, and lets them go on', async () => {
    const page = await start({ more: true, ahead: 34, tomorrow: { due: 3, fresh: 5 } });
    expect(numbersOf(page)).toEqual([]);
    expect(says(page)).toBe('All done8 tomorrow');
    await at(page, 'study-more-10').trigger('click');
    await settle();
    // Which deck brings them is for the server to say.
    expect(sent['POST /more']).toMatchObject({ count: 10, reader: 7 });
    expect(router.push).toHaveBeenLastCalledWith('/srs/learn');
    expect(at(page, 'study-ahead').text()).toBe('Go ahead with 34 words from tomorrow');
    await at(page, 'study-ahead').trigger('click');
    expect(router.push).toHaveBeenLastCalledWith('/srs/learn?ahead=20522');
  });

  test('offers no more than there is', async () => {
    const page = await start({ cards: 7, saved: 7 });
    for (const id of ['study-more-10', 'study-ahead', 'study-listen', 'study-day-more']) {
      expect([id, at(page, id).exists()]).toEqual([id, false]);
    }
  });

  test('takes away the extra words that are left, and says how many they are', async () => {
    const page = await start({ counts: { ...counts, newLeft: 24, newDone: 6 }, extraLeft: 20 });
    expect(read(page, 'study-day-extra')).toContain('You are seeing 20 new cards over your limit');
    numbers = numbersWith({ counts: { ...counts, newLeft: 4, newDone: 6 }, extraLeft: 0 });
    await at(page, 'study-fewer').trigger('click');
    await settle();
    expect(sent['PATCH /settings']).toMatchObject({ options: { extraNew: null } });
    expect(numbersOf(page)).toEqual([4, 0, 0]);
    expect(at(page, 'study-day-extra').exists()).toBe(false);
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
    expect(read(page, 'study-day-new-wait')).toBe('No new words until your reviews go down');
    const fewer = await start({ counts: due, newWait: 'fewer' });
    expect(read(fewer, 'study-day-new-wait')).toBe('No new words until your reviews go down');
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
    expect(deck(3).get('[data-testid="study-deck-start"]').attributes('href')).toBe('/srs/learn?deck=3');
    await deck(2).get('[data-testid="study-deck-start"]').trigger('click');
    expect(said).toEqual(['JLPT is done for today']);
  });

  test('without a deck or a card it is what a first one can be made of', async () => {
    const page = await start({ cards: 0, decks: [], since: null });
    expect(page.findComponent({ name: 'StudyHomeFirstVisit' }).exists()).toBe(true);
    expect(at(page, 'study-decks').exists()).toBe(false);
  });
});

describe('the first steps', () => {
  const beginner = (template = 'senren') =>
    settings({ options: { introduced: false, template } as StudySettings['options'] });
  beforeEach(() => {
    router.push.mockImplementation(({ hash }) => void (route.hash = hash));
    router.replace.mockImplementation(() => void (route.hash = ''));
  });
  afterEach(() => {
    router.push.mockReset();
    router.replace.mockReset();
    isPhone.value = false;
    firstSteps.shown = true;
    route.hash = '';
  });
  async function home(change: Partial<StudySummary> = {}, template?: string) {
    saved = beginner(template);
    numbers = summary({ cards: 0, since: null, ...change });
    const page = open(StudyPage);
    await settle();
    return page;
  }
  const isThere = (page: Page) => at(page, 'study-first-box').exists();
  const next = async (page: Page) => {
    await at(page, 'study-first-next').trigger('click');
    await settle();
  };
  const step = (page: Page) => at(page, 'study-first-steps').attributes('data-step');

  test('are seen by nobody while they are put away, not even at their address', async () => {
    firstSteps.shown = false;
    route.hash = '#first-steps';
    const page = await home();
    expect(isThere(page)).toBe(false);
    expect(at(page, 'study-first-steps').exists()).toBe(false);
  });

  test('say how it works, and then ask how many new words a day and which design', async () => {
    const page = await home();
    await at(page, 'study-first-start').trigger('click');
    await settle();
    expect(step(page)).toBe('how');
    const cardsOfHow = at(page, 'study-how')
      .findAll('.how__card')
      .map((one) => one.text());
    expect(cardsOfHow[0]).toMatch(/^犬$/);
    expect(cardsOfHow[1]).toContain('dog');
    // The waits are the ones that a new word really has.
    expect(cardsOfHow[2]?.replace(/\s+/g, ' ')).toMatch(/\d+ ?d.*10 ?m/);
    await next(page);
    expect(step(page)).toBe('decks');
    expect(at(page, 'study-how-decks').text()).toMatch(/犬.*Each word is a card/);
    await next(page);
    expect(step(page)).toBe('card');
    expect(at(page, 'study-how-card').text()).toMatch(/I already know it\s*You will not be asked it again/);
    await next(page);
    expect(at(page, 'study-first-pace-10').text()).toMatch(/About 12 min a day\s*Recommended/);
    expect(at(page, 'study-first-pace-20').text()).toContain('Intense');
    await at(page, 'study-first-pace-20').get('input').trigger('change');
    await next(page);
    expect(step(page)).toBe('design');
    // Ours is not among them, and the usual one is chosen.
    expect(page.findAll('.first-steps__names input').map((one) => one.attributes('value'))).toEqual([
      'senren',
      'kiku',
      'lapis',
    ]);
    expect(at(page, 'study-first-sample-senren').classes()).toContain('is-on');
    await at(page, 'study-first-design-lapis').setValue();
    expect(at(page, 'study-first-sample-lapis').classes()).toContain('is-on');
    expect(at(page, 'study-first-credit').exists()).toBe(true);
    // A review to play with: nothing of it is saved.
    await at(page, 'study-try-card').trigger('click');
    // A second tap as quick as that would be for the button that was there.
    vi.setSystemTime(Date.now() + 400);
    await at(page, 'study-answer-3').trigger('click');
    expect(at(page, 'study-try-says').text()).toMatch(/come back in \d+ days/);
    expect(at(page, 'study-reveal').exists()).toBe(true);
    expect(calls).not.toContain('PATCH /settings');
    const loads = calls.filter((call) => call === 'GET ').length;
    await next(page);
    expect(sent['PATCH /settings']).toMatchObject({ newPerDay: 20, options: { introduced: true, template: 'lapis' } });
    expect(calls.filter((call) => call === 'GET ')).toHaveLength(loads + 1);
    expect(isThere(page)).toBe(false);
  });

  test('leave our design to whoever chose it in the settings', async () => {
    const page = await home({}, 'nadeshiko');
    await at(page, 'study-first-start').trigger('click');
    await settle();
    for (let one = 0; one < 3; one += 1) await next(page);
    expect([step(page), at(page, 'study-first-next').text()]).toEqual(['pace', 'Done']);
    await next(page);
    expect(sent['PATCH /settings']).toEqual({ options: { introduced: true }, reader: 7 });
    expect(saved.options.template).toBe('nadeshiko');
  });

  test('tell how it works one card at a time on a phone', async () => {
    isPhone.value = true;
    const page = await home();
    await at(page, 'study-first-start').trigger('click');
    await settle();
    const told = () => page.findAll('.how__says h3').map((one) => one.text());
    expect(told()).toEqual(['1. See the word']);
    await next(page);
    expect([step(page), told()]).toEqual(['how', ['2. Look at the answer']]);
    await next(page);
    await next(page);
    expect([step(page), told().length]).toEqual(['decks', 3]);
    await at(page, 'study-first-back').trigger('click');
    expect([step(page), told()]).toEqual(['how', ['3. It comes back']]);
    // Turned, there is room for the three.
    isPhone.value = false;
    await settle();
    expect(told()).toHaveLength(3);
    await next(page);
    expect(step(page)).toBe('decks');
  });

  test('wait for whoever leaves them, and go away for good with "×"', async () => {
    const page = await home();
    await at(page, 'study-first-start').trigger('click');
    // They take the place of the page.
    expect([isThere(page), at(page, 'study-first-steps').exists()]).toEqual([false, true]);
    await at(page, 'study-first-close').trigger('click');
    await settle();
    expect([isThere(page), at(page, 'study-first-steps').exists()]).toEqual([true, false]);
    expect(calls).not.toContain('PATCH /settings');

    await at(page, 'study-first-away').trigger('click');
    expect(isThere(page)).toBe(false);
    await settle();
    expect(saved.options).toMatchObject({ introduced: true, template: 'senren' });
    closePages();
    const again = open(StudyPage);
    await settle();
    expect(isThere(again)).toBe(false);
  });

  test('are there before the first deck, and not for whoever has studied for long', async () => {
    const before = await home({ decks: [] });
    expect([isThere(before), before.find('study-home-first-visit-stub').exists()]).toEqual([true, true]);
    closePages();
    const { day } = summary();
    expect(isThere(await home({ cards: 9, since: day - 6 }))).toBe(true);
    closePages();
    expect(isThere(await home({ cards: 9, since: day - 7 }))).toBe(false);
  });
});

describe('the start page opened again', () => {
  const numbersOn = (day: number, due: number) =>
    summary({ day, cards: 9, since: 20_400, decks: [studyDeck()], counts: { ...summary().counts, due } });
  /** The site as it is after being closed: only what the device keeps is left. */
  async function reopen(answer: StudySummary) {
    closePages();
    states.clear();
    numbers = answer;
    delays['GET '] = 500;
    const page = open(StudyPage);
    await settle();
    return page;
  }
  const deck = (page: Page) => at(page, 'study-deck-1');
  beforeEach(async () => {
    site.app.buildId = 'one';
    numbers = numbersOn(20_522, 45);
    open(StudyPage);
    await settle();
  });

  test('has at once what it showed the last time, and then what the server says', async () => {
    const page = await reopen(numbersOn(20_522, 12));
    expect([numbersOf(page), at(page, 'study-skeleton').exists()]).toEqual([[0, 0, 45], false]);
    await settle(500);
    expect(numbersOf(page)).toEqual([0, 0, 12]);
    expect(numbersOf(await reopen(numbersOn(20_522, 3)))).toEqual([0, 0, 12]);
  });

  test('on another day has the decks, and a place for how many cards that day has', async () => {
    vi.setSystemTime(NOON + DAY);
    const page = await reopen(numbersOn(20_523, 12));
    expect(deck(page).text()).toContain('JLPT N5');
    // Pressed already, it is studied: that it is done would be of the day before.
    expect(deck(page).get('[data-testid="study-deck-start"]').attributes('href')).toBe('/srs/learn?deck=1');
    expect([at(page, 'study-day').exists(), at(page, 'study-day-skeleton').exists()]).toEqual([false, true]);
    expect(
      deck(page)
        .findAll('.deck__count')
        .map((one) => one.text()),
    ).toEqual(['', '', '']);
    await settle(500);
    expect([numbersOf(page), at(page, 'study-day-skeleton').exists()]).toEqual([[0, 0, 12], false]);
  });

  /** The reader answers a card in a tab that they close. */
  async function answerOne() {
    closePages();
    cards = [studyCard('1:たべる:reading'), studyCard('2:のむ:reading')];
    open(ReviewPage);
    await settle(1_000);
    for (const key of [' ', '2']) await press(key);
    closePages();
  }
  /** The numbers of the day, or that they are on their way. */
  const day = (page: Page) => (at(page, 'study-day-skeleton').exists() ? 'coming' : numbersOf(page));

  test('after a review in another tab has the decks, and the numbers once they have it', async () => {
    await answerOne();
    numbers = numbersOn(20_522, 44);
    delays['GET '] = 500;
    const page = open(StudyPage);
    await settle();
    expect([day(page), deck(page).text()]).toEqual(['coming', expect.stringContaining('JLPT N5')]);
    await settle(500);
    expect(day(page)).toEqual([0, 0, 44]);
    closePages();
    const again = open(StudyPage);
    await settle();
    expect(day(again)).toEqual([0, 0, 44]);
  });

  test('has the ones of before only when nobody can say how many there are now', async () => {
    await answerOne();
    faults['GET '] = 503;
    const page = open(StudyPage);
    await settle();
    expect(day(page)).toEqual([0, 0, 45]);
  });

  test('has nothing from before something that was changed on this device', async () => {
    await answerOne();
    const page = await reopen(numbersOn(20_522, 44));
    expect(at(page, 'study-skeleton').exists()).toBe(true);
    await settle(500);
    expect(numbersOf(page)).toEqual([0, 0, 44]);
    expect(numbersOf(await reopen(numbersOn(20_522, 3)))).toEqual([0, 0, 44]);
  });

  test('has nothing of somebody else, nor of another version of the site', async () => {
    account.userId = '8';
    expect(at(await reopen(numbersOn(20_522, 12)), 'study-skeleton').exists()).toBe(true);
    account.userId = '7';
    site.app.buildId = 'two';
    expect(at(await reopen(numbersOn(20_522, 12)), 'study-skeleton').exists()).toBe(true);
  });

  /** They were in another tab, and come back to this one. */
  async function comeBack() {
    const seen = vi.spyOn(document, 'visibilityState', 'get');
    for (const state of ['hidden', 'visible'] as const) {
      seen.mockReturnValue(state);
      document.dispatchEvent(new Event('visibilitychange'));
      await settle();
    }
    seen.mockRestore();
  }
  const asked = () => calls.filter((call) => call === 'GET ').length;

  test('back to its tab, what they did on another device comes in its place', async () => {
    const [page] = pages as Page[];
    if (!page) throw new Error('No page');
    calls = [];
    await settle(9_000);
    await comeBack();
    // They were read just now.
    expect(asked()).toBe(0);
    numbers = numbersOn(20_522, 12);
    delays['GET '] = 500;
    await settle(2_000);
    await comeBack();
    expect([asked(), day(page)]).toEqual([1, [0, 0, 45]]);
    await settle(500);
    expect(day(page)).toEqual([0, 0, 12]);
  });

  test('back to its tab after a review in another one, it has what that one left, or waits for it', async () => {
    const [page] = pages as Page[];
    if (!page) throw new Error('No page');
    numbers = numbersOn(20_522, 44);
    delays['GET '] = 500;
    await settle(1_000);
    studyChanged();
    await comeBack();
    expect(day(page)).toBe('coming');
    await settle(500);
    expect(day(page)).toEqual([0, 0, 44]);

    await settle(1_000);
    studyChanged();
    const left = { ...JSON.parse(localStorage.getItem(HOME_KEY) ?? ''), summary: numbersOn(20_522, 43) };
    localStorage.setItem(HOME_KEY, JSON.stringify({ ...left, readAt: Date.now() }));
    numbers = numbersOn(20_522, 43);
    await comeBack();
    expect(day(page)).toEqual([0, 0, 43]);
  });

  test('without a connection says so, in place of numbers that nobody can vouch for', async () => {
    faults['GET '] = 503;
    const page = await reopen(numbersOn(20_522, 12));
    expect(numbersOf(page)).toEqual([0, 0, 45]);
    await settle(500);
    expect([page.text(), at(page, 'study-day').exists()]).toEqual([
      expect.stringContaining(studyI18n.t('study.review.loadFailed')),
      false,
    ]);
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
    expect(at(page, 'study-start-offline').attributes('href')).toBe('/srs/learn');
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
    // And the first cards are the ones of that pace.
    expect(calls.filter((call) => call === 'POST /session')).toHaveLength(1);
    expect(calls.indexOf('POST /session')).toBeGreaterThan(calls.lastIndexOf('GET '));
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
  expect(router.replace).toHaveBeenCalledWith('/srs');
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
  expect(router.replace).toHaveBeenCalledExactlyOnceWith({ path: '/srs', query: {} });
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

describe('back from a review', () => {
  const word = (n: number) => studyCard(`${n + 1}:たべる:reading`, { deck: 1, source: 1, schedule: reviewSchedule() });
  /** A day with cards of its only deck, and what was done in it. */
  function dayWith(cards: { fresh?: number; later?: number; due?: number }, answers = 0): StudySummary {
    const { fresh = 0, later = 0, due = 0 } = cards;
    const minutes = estimateMinutes(USUAL_PACE, later + due, fresh);
    return summary({
      cards: 9,
      since: 20_400,
      counts: { ...summary().counts, due, later, newLeft: fresh },
      minutes,
      nextDueAt: due > 0 || later === 0 ? null : Date.now() + 10 * 60_000,
      decks: [studyDeck({ today: { fresh, learning: later, due, minutes } })],
      today: { answers, words: answers, seconds: 0 },
    });
  }
  /** From the start page to a review of these, with the server far away from then on. */
  async function begin(count: number, day = dayWith({ due: count })): Promise<Page> {
    numbers = day;
    open(StudyPage);
    await settle();
    await go('/srs/learn');
    cards = Array.from({ length: count }, (_, n) => word(n));
    const page = open(ReviewPage);
    await settle();
    for (const call of ['GET ', 'GET /rounds', 'GET /catch-up', 'POST /reviews', 'POST /undo']) delays[call] = 500;
    await settle(1_000);
    return page;
  }
  const answer = async (...grades: string[]) => {
    for (const grade of grades) for (const key of [' ', grade]) await press(key);
  };
  const inDeck = (page: Page) => page.findAll('.deck__count').map((one) => one.text());
  /** The start page, which does not change any more once it is open. Says how long (ms) the review held it back. */
  async function arrive(): Promise<{ page: Page; held: number }> {
    const held = await go('/srs');
    const page = open(StudyPage);
    await settle();
    const atOnce = page.html();
    for (let seconds = 0; seconds < 5; seconds++) {
      await settle(1_000);
      expect(page.html(), `after ${seconds + 1} s`).toBe(atOnce);
    }
    return { page, held };
  }

  test('left half way, it opens at once with the cards as they are now', async () => {
    await begin(4, dayWith({ due: 4, fresh: 2 }));
    // One that they knew, and another that they did not.
    await answer('2', '1');
    numbers = dayWith({ due: 2, later: 1, fresh: 2 }, 2);
    await settle(2_000);
    calls = [];
    const { page, held } = await arrive();
    expect(held).toBe(0);
    expect(numbersOf(page)).toEqual([2, 1, 2]);
    expect(inDeck(page)).toEqual(['New: 2', 'Learning: 1', 'Review: 2']);
    expect(read(page, 'study-day-studied')).toContain('Studied 2 cards');
    // The header of the site has the same.
    expect(states.get('nd-study-waiting')?.value).toMatchObject({ fresh: 2, due: 3 });
  });

  test('right after an answer, it is that answer that they wait for, with its card in sight', async () => {
    const review = await begin(4);
    await answer('2');
    numbers = dayWith({ due: 3 }, 1);
    const [leave] = leaves;
    void leave?.({ path: '/srs', fullPath: '/srs' });
    await settle(100);
    expect(review.find('article').text()).toBe(word(1).key);
    expect(review.findAll('[inert]').map((one) => one.classes()[0])).toEqual(['review__body', 'review__grades']);
    const { page, held } = await arrive();
    expect(held).toBeLessThanOrEqual(400);
    expect([inDeck(page), calls.filter((call) => call === 'POST /reviews')]).toEqual([
      ['New: 0', 'Learning: 0', 'Review: 3'],
      ['POST /reviews'],
    ]);
  });

  test('nobody waits for ever, and what comes later takes its place there', async () => {
    await begin(4);
    delays['POST /reviews'] = 8_000;
    await answer('2');
    numbers = dayWith({ due: 3 }, 1);
    expect(await go('/srs')).toBe(5_000);
    const page = open(StudyPage);
    await settle();
    // The ones from before that answer are not told.
    expect(at(page, 'study-day-left').exists()).toBe(false);
    await settle(5_000);
    expect(inDeck(page)).toEqual(['New: 0', 'Learning: 0', 'Review: 3']);
  });

  test('another page is not held back', async () => {
    await begin(4);
    await answer('2');
    expect(await go('/search/猫')).toBe(0);
  });

  test('what the start page was still asking when they left it comes too late to change anything', async () => {
    numbers = dayWith({ due: 4 });
    open(StudyPage);
    await settle();
    await go('/srs/stats');
    delays['GET '] = 5_000;
    open(StudyPage);
    await settle();
    await go('/srs/learn');
    cards = [word(0), word(1), word(2), word(3)];
    open(ReviewPage);
    await settle();
    await answer('2');
    numbers = dayWith({ due: 3 }, 1);
    const { page } = await arrive();
    expect(inDeck(page)).toEqual(['New: 0', 'Learning: 0', 'Review: 3']);
  });

  test('done, the last card stays until the server has it, and then the page is there with all of it', async () => {
    const review = await begin(2);
    calls = [];
    numbers = dayWith({}, 2);
    await answer('2', '2');
    expect(router.replace).not.toHaveBeenCalled();
    expect([review.find('article').text(), at(review, 'study-end').exists()]).toEqual([word(1).key, false]);
    await settle(500);
    expect(router.replace.mock.calls).toEqual([['/srs']]);
    expect([review.find('article').text(), at(review, 'study-end').exists()]).toEqual([word(1).key, false]);
    // The answer brought it: nobody asks for anything else.
    expect(calls).toEqual(['POST /reviews', 'POST /finish']);
    const { page, held } = await arrive();
    expect(held).toBe(0);
    expect(says(page)).toContain('All done');
    expect(at(page, 'study-undo').text()).toBe('Undo');
  });

  test('with the last answer taken back, whoever leaves that card as it is finds it there at once', async () => {
    await begin(2);
    numbers = dayWith({}, 2);
    await answer('2', '2');
    await settle(500);
    const { page: done } = await arrive();
    numbers = dayWith({ due: 1 }, 1);
    await at(done, 'study-undo').trigger('click');
    await settle(600);
    expect(router.push).toHaveBeenCalledWith('/srs/learn');
    cards = [word(1)];
    await go('/srs/learn');
    open(ReviewPage);
    await settle();
    const { page, held } = await arrive();
    expect(held).toBe(0);
    expect(inDeck(page)).toEqual(['New: 0', 'Learning: 0', 'Review: 1']);
    expect(read(page, 'study-day-studied')).toContain('Studied 1 card');
  });

  test('what could not be saved is said there', async () => {
    await begin(2);
    faults['POST /reviews'] = 503;
    await answer('2', '2');
    const page = await goHome();
    await settle(1_000);
    expect(read(page, 'study-unsent')).toContain('2 answers not saved yet');
  });

  test('the round of now is there at once too', async () => {
    const plan = { from: NOON, until: NOON + 4 * 3_600_000, every: 60, cards: null, late: 'spread', extra: null };
    saved = settings({ options: { rounds: plan } as never });
    going = { times: [], left: 8 };
    await begin(8);
    await answer('2');
    numbers = dayWith({ due: 7 }, 1);
    going = { times: [Date.now()], left: 7 };
    const { page } = await arrive();
    expect(left(page)).toBe('1to do');
  });

  test('so is the day that their pile ends', async () => {
    saved = settings({ options: { catchUp: { perDay: 30, since: 20_510 } } as never });
    await begin(8);
    await answer('2');
    numbers = dayWith({ due: 7 }, 1);
    const { page } = await arrive();
    expect(read(page, 'study-day-note')).toContain('Back to normal by March 24');
  });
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
