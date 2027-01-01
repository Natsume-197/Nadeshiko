// @vitest-environment happy-dom
import type { AnkiDeckCard, AnkiDeckView } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { nextTick, reactive, type Ref, ref } from 'vue';
import { ankiDeckServer, deckCard, deckView, deckWith } from '../../../test/anki-deck-server';
import { fetchFrom } from '../../../test/fetch-from';
import { studyStubs } from '../../../test/study-components';
import {
  ankiLook,
  DAY,
  NOON,
  RULES,
  reviewSchedule,
  scene,
  settings,
  studyCard,
  studyDeck,
  summary,
} from '../../../test/study-fixtures';
import { studyI18n } from '../../../test/study-i18n';
import { StudyServer } from '../../../test/study-server';
import AnkiCard from '~/components/study/anki/Card.vue';
import EndScreen from '~/components/study/EndScreen.vue';
import GradeBar from '~/components/study/GradeBar.vue';
import SessionShell from '~/components/study/SessionShell.vue';
import SlippingHelp from '~/components/study/SlippingHelp.vue';
import { useKnownAnkiDeck } from '~/composables/useAnkiDeck';
import { useAnswerTimer } from '~/composables/useAnswerTimer';
import { useHomeBehind } from '~/composables/useHomeBehind';
import { useReviewKeys } from '~/composables/useReviewKeys';
import { useSessionUndo } from '~/composables/useSessionUndo';
import { useStudy } from '~/composables/useStudy';
import { useStudyWaiting } from '~/composables/useStudyWaiting';
import { useStudyRounds } from '~/composables/useStudyRounds';
import { useStudySession } from '~/composables/useStudySession';
import type { StudyCard, StudyOptions } from '~/utils/study';

/** The cards of the reader's Anki on the review page, alone and among the words that are studied here, with the real
 * state, buttons and texts of the page. The servers and the page inside the frame are doubles. */

const captured: unknown[] = [];
vi.mock('~/utils/posthogClient', () => ({
  posthog: { capture: (...event: unknown[]) => void captured.push(event) },
}));
vi.mock('~/utils/reportError', () => ({ reportError: vi.fn() }));
vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: vi.fn(),
}));

const infos: string[] = [];
vi.mock('~/utils/toast', () => ({ useToastInfo: (message: string) => void infos.push(message) }));
vi.mock('~/stores/player', () => ({ usePlayerStore: () => ({ hidePlayer: vi.fn() }) }));

const account = reactive({ userId: '7', isLoggedIn: true, getBasicInfo: vi.fn() });
const router = { push: vi.fn(), replace: vi.fn() };
const route = { query: {} as Record<string, string>, fullPath: '/srs/learn' };
const audio = {
  playing: ref(false),
  sounding: ref<string | null>(null),
  failed: ref(false),
  play: vi.fn(),
  goOnWith: vi.fn(),
  stop: vi.fn(),
  preload: vi.fn(),
};
vi.stubGlobal('definePageMeta', () => {});
vi.stubGlobal('useSeoMeta', () => {});
vi.stubGlobal('userStore', () => account);
const cardOrigin = ref('https://cards.test');
vi.stubGlobal('useRuntimeConfig', () => ({ public: { cardOrigin: cardOrigin.value } }));
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
vi.stubGlobal('useLocalePath', () => (path: string) => path);
const loadOverview = vi.fn();
vi.stubGlobal('useVocabulary', () => ({ loadOverview }));
vi.stubGlobal('useRouter', () => router);
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useLoginModal', () => ({ isLoginModalOpen: ref(false), openLoginModal: vi.fn() }));
vi.stubGlobal('useIsDark', () => ref(true));
vi.stubGlobal('useActionToast', () => vi.fn());
vi.stubGlobal('useSceneAudio', () => audio);
vi.stubGlobal('useStudyRounds', useStudyRounds);
vi.stubGlobal('useModalState', () => ({ isAnyModalOpen: ref(false) }));
vi.stubGlobal('useDropdownState', () => ({
  openDropdownId: ref(null),
  isTokenTooltipOpen: ref(false),
  dismissTokenTooltips: () => {},
}));
vi.stubGlobal('useOfflineStudy', () => ({ refresh: vi.fn() }));
vi.stubGlobal('useCardTemplates', () => ({ templateOf: (id?: string) => (id === 'kiku' ? id : null) }));
vi.stubGlobal('useStudySession', useStudySession);
const states = new Map<string, Ref>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) states.set(key, ref(init()));
  return states.get(key);
});
vi.stubGlobal('useStudy', useStudy);
vi.stubGlobal('useHomeBehind', useHomeBehind);
vi.stubGlobal('useStudyWaiting', useStudyWaiting);
/** What the page does when another one is asked for. */
let leave: (to: { path: string }) => Promise<void>;
vi.stubGlobal('onBeforeRouteLeave', (guard: typeof leave) => {
  leave = guard;
});
vi.stubGlobal('useKnownAnkiDeck', useKnownAnkiDeck);
vi.stubGlobal('useSessionUndo', useSessionUndo);
vi.stubGlobal('useReviewKeys', useReviewKeys);
vi.stubGlobal('useAnswerTimer', useAnswerTimer);

import ReviewPage from './learn.vue';

const t = (key: string, values: Record<string, unknown> = {}, count = 1) => studyI18n.t(key, values, count);
const FILES = 'https://cards.test/d/pass-1/';
/** Words that are studied here, called w1, w2… on the page. */
const due = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    studyCard(`w${index + 1}:たべる:reading`, { schedule: reviewSchedule() }),
  );
const reviews = (count: number, over: Partial<AnkiDeckCard> = {}) =>
  Array.from({ length: count }, (_, index) =>
    deckCard(index + 1, { schedule: reviewSchedule({ dueAt: NOON - DAY }), ...over }),
  );

let server: ReturnType<typeof ankiDeckServer>;
/** The words that are studied here. */
let words: StudyServer;
let page: VueWrapper;
/** What the page inside the frame has been told. */
let told: Array<Record<string, unknown> & { type: string }>;
const inside = { postMessage: (message: (typeof told)[number]) => void told.push(message) };
const drawn = () => told.findLast(({ type }) => type === 'show');

const at = (id: string) => page.find(`[data-testid="${id}"]`);
const read = (id: string) => at(id).text().replace(/\s+/g, ' ');
/** The word on the table, if it is one of those. */
const ours = () => (page.find('article').exists() ? page.find('article').text().split(':')[0] : null);
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
async function press(key: string) {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  await settle();
}
/** The page inside the frame says something. */
async function say(type: string, more: Record<string, unknown> = {}) {
  const data = { nadeshikoCard: true, type, ...more };
  window.dispatchEvent(Object.assign(new Event('message'), { data, source: inside, origin: 'null' }));
  await settle();
}
const shown = () => say('shown', { turn: drawn()?.turn });

async function open(deck: AnkiDeckView | null, cards: AnkiDeckCard[] = [], query: typeof route.query = {}) {
  Object.assign(server, { deck, cards });
  route.query = query;
  page = mount(ReviewPage, {
    attachTo: document.body,
    global: {
      components: {
        StudySessionShell: SessionShell,
        StudyGradeBar: GradeBar,
        StudyAnkiCard: AnkiCard,
        StudyEndScreen: EndScreen,
      },
      stubs: {
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        SearchDropdownContainer: true,
        SearchDropdownMainButton: true,
        SearchDropdownContent: true,
        SearchDropdownItem: true,
        StudyMoreMenu: studyStubs.StudyMoreMenu,
        StudyMenuItem: studyStubs.StudyMenuItem,
        StudyReviewCard: { props: ['card'], template: '<article>{{ card.key }}</article>' },
        StudyTemplateCard: { props: ['card', 'idle'], template: '<aside :data-idle="idle">{{ card.key }}</aside>' },
        StudyEditCard: { props: ['open'], template: '<i v-if="open" data-testid="editing" />' },
        StudyCardsScenePicker: true,
        StudyRestScreen: true,
        StudyShortcuts: true,
        StudySlippingHelp: SlippingHelp,
        LazySearchModalContext: true,
        LazyPlayerAudioPlayer: true,
        UiBaseIcon: true,
      },
    },
  });
  await settle();
}
/** The review, with the frame of the first card up. */
async function review(cards = reviews(3), deck = deckView()) {
  await open(deck, cards);
  await say('ready');
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOON);
  vi.clearAllMocks();
  cardOrigin.value = 'https://cards.test';
  // The page of the frame never loads: this one stands for it.
  Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', { configurable: true, get: () => inside });
  localStorage.clear();
  states.clear();
  infos.length = 0;
  captured.length = 0;
  told = [];
  server = ankiDeckServer();
  words = new StudyServer();
  words.answeredInAnki = () => server.answers.length;
  words.ankiDecks = () => server.state();
  vi.stubGlobal('$fetch', async (path: string, options: { body?: { home?: true } } = {}) => {
    if (path.startsWith('/v1/user/study')) return words.fetch(path, options);
    const answer = await fetchFrom(server)(path, options);
    return options.body?.home ? { ...answer, home: words.home(7) } : answer;
  });
});
afterEach(() => {
  page.unmount();
  vi.useRealTimers();
});

describe('a card of Anki', () => {
  test('is drawn as Anki sent it, and turned with Space', async () => {
    await review();
    expect(at('study-frame').attributes()).toMatchObject({ src: `${FILES}card.html`, sandbox: 'allow-scripts' });
    expect(drawn()).toMatchObject({
      html: '<style>.card { color: teal }</style><b>front 1</b>',
      bodyClass: expect.stringMatching(/^card card1 .*nightMode/),
      back: false,
      isOwn: true,
    });
    await press(' ');
    expect(drawn()).toMatchObject({ html: expect.stringContaining('back 1'), back: true });
  });

  test('has four buttons with their waits, or the two that the reader uses', async () => {
    words.options = { buttons: 4 };
    await review();
    await press(' ');
    expect(read('study-answer-1')).toMatch(/^Again *10.min$/);
    expect(read('study-answer-4')).toMatch(/^Easy *\d+ (days|months)$/);
    page.unmount();

    server.settings = settings();
    words.options = {};
    await review();
    await press(' ');
    expect(at('study-answer-2').exists()).toBe(false);
    expect(at('study-answer-3').exists()).toBe(true);
  });

  test('is turned by a swipe and answered by another', async () => {
    await review();
    await say('answer', { side: 'left' });
    expect(server.answers).toEqual([]);
    expect(at('study-answer-3').exists()).toBe(true);
    await say('answer', { side: 'right' });
    expect(drawn()?.html).toContain('front 2');
    await settle(2_000);
    expect(server.answers).toMatchObject([{ card: 1, rating: 3 }]);
  });

  test('says when it takes long, goes on by itself, and can be tried again', async () => {
    await review();
    await settle(2_000);
    expect(read('anki-deck-trouble')).toContain(t('ankiDeck.review.slow'));
    await shown();
    expect(at('anki-deck-trouble').exists()).toBe(false);

    await press(' ');
    await say('failed', { turn: drawn()?.turn });
    expect(read('anki-deck-trouble')).toContain(t('ankiDeck.review.broken'));
    // It can be answered all the same: they know the card.
    expect(at('study-answer-3').exists()).toBe(true);
    const frame = at('study-frame').element;
    await at('anki-deck-trouble').find('button').trigger('click');
    expect(at('study-frame').element).not.toBe(frame);
    await say('ready');
    await shown();
    expect(at('anki-deck-trouble').exists()).toBe(false);
  });

  test('that stopped the page the last time is not drawn until they ask for it', async () => {
    const unfinished = () => localStorage.getItem('nd-anki-unfinished:7');
    await review();
    await shown();
    // Its code may still be waiting to run.
    expect(unfinished()).toBe('["1"]');
    await settle(1_000);
    expect(unfinished()).toBeNull();
    await press(' ');
    // The page goes away without another word.
    localStorage.setItem('kept', unfinished() ?? '');
    page.unmount();
    expect(unfinished()).toBeNull();
    localStorage.setItem('nd-anki-unfinished:7', localStorage.getItem('kept') ?? '');
    told = [];

    await review();
    await settle(3_000);
    expect(read('anki-deck-trouble')).toContain(t('ankiDeck.review.stopped'));
    expect(at('study-frame').exists()).toBe(false);
    await at('anki-deck-leave').trigger('click');
    await say('ready');
    expect(drawn()?.html).toContain('front 2');
    await shown();
    await settle(1_000);
    // It is still the one to be careful with.
    expect(unfinished()).toBe('["1"]');
    page.unmount();

    await review();
    await at('anki-deck-trouble').find('button').trigger('click');
    await say('ready');
    expect(drawn()?.html).toContain('front 1');
    await shown();
    await settle(1_000);
    expect(at('anki-deck-trouble').exists()).toBe(false);
    expect(unfinished()).toBeNull();
  });

  test('that left the page in pieces does not take the next one with it', async () => {
    await review();
    await press(' ');
    await say('failed', { turn: drawn()?.turn });
    const frame = at('study-frame').element;
    await press('3');
    expect(at('study-frame').element).not.toBe(frame);
    expect(at('anki-deck-trouble').exists()).toBe(false);
  });
});

describe('the sounds', () => {
  const sounding = () =>
    reviews(2, {
      front: 'x[anki:play:q:0]',
      back: 'x[anki:play:q:0][anki:play:a:0]',
      sounds: { front: ['猫 1.mp3'], back: ['文.mp3', null] },
    });
  const WORD = `${FILES}${encodeURIComponent('猫 1.mp3')}`;
  const SENTENCE = `${FILES}${encodeURIComponent('文.mp3')}`;

  test('of each side play when it shows, and all of them again when asked', async () => {
    await review(sounding());
    expect(audio.play).toHaveBeenLastCalledWith([WORD]);
    expect(audio.preload).toHaveBeenLastCalledWith([], expect.objectContaining({ others: [WORD, SENTENCE] }));
    await press(' ');
    expect(audio.play).toHaveBeenLastCalledWith([SENTENCE]);
    await press('r');
    expect(audio.play).toHaveBeenLastCalledWith([WORD, SENTENCE]);
    await say('play', { side: 'q', index: 0 });
    expect(audio.play).toHaveBeenLastCalledWith(WORD);
    // One that is only in Anki.
    audio.play.mockClear();
    await say('play', { side: 'a', index: 1 });
    expect(audio.play).not.toHaveBeenCalled();
  });

  test('wait to be asked if they do in Anki', async () => {
    server.rules = [{ ...RULES, autoplay: false }];
    await review(sounding());
    await press(' ');
    expect(audio.play.mock.calls.flatMap(([sounds]) => sounds)).toEqual([]);
    audio.play.mockClear();
    await at('anki-deck-replay').trigger('click');
    expect(audio.play).toHaveBeenCalledExactlyOnceWith([WORD, SENTENCE]);
  });

  test('there is no button for a card without any', async () => {
    await review();
    expect(at('anki-deck-replay').attributes('disabled')).toBeDefined();
  });
});

describe('a session of that deck', () => {
  test('ends on the start page, which knows how the deck is now', async () => {
    await review(reviews(2));
    for (const _ of [1, 2]) {
      await press(' ');
      await press('3');
    }
    await settle(2_000);
    expect(router.replace).toHaveBeenCalledExactlyOnceWith('/srs');
    expect(states.get('nd-anki-deck')?.value).toMatchObject({ reader: '7', decks: [{ id: 5, waiting: 2 }] });
    expect(captured).toEqual([
      ['study_session_started', { cards: 2, anki: true }],
      ['study_session_finished', { answers: 2 }],
    ]);
    // The titles say how much of them they know with what they learned here.
    expect(loadOverview).toHaveBeenCalledExactlyOnceWith(true);
  });

  test.each([
    ['', false],
    [' unless Anki has it', true],
  ])('its last answer can be taken back from there%s', async (_, isInAnki) => {
    route.fullPath = '/srs/learn?deck=105';
    await review(reviews(1));
    await press(' ');
    await press('3');
    await settle(2_000);
    page.unmount();
    if (isInAnki) server.taken.add(server.answers[0]?.clientId ?? '');
    expect(await useSessionUndo().undo()).toBe(isInAnki ? null : '/srs/learn?deck=105');
    expect(server.answers).toHaveLength(isInAnki ? 1 : 0);
    expect(infos).toEqual(isInAnki ? [t('ankiDeck.review.tooLate')] : []);
    // There is only one way back.
    expect(await useSessionUndo().undo()).toBeNull();
  });

  test('says that an answer Anki already has can’t be taken back', async () => {
    await review();
    await press(' ');
    await press('3');
    await settle(2_000);
    server.taken.add(server.answers[0]?.clientId ?? '');
    await press('u');
    await settle(2_000);
    expect(read('anki-deck-too-late')).toBe(t('ankiDeck.review.tooLate'));
    expect(drawn()?.html).toContain('front 2');
    expect(server.answers).toHaveLength(1);
  });

  test.each([
    ['they removed it', null],
    ['nothing has come yet', deckView({ status: 'asked' })],
    ['they stopped it', deckView({ status: 'paused' })],
    ['it can’t be here', deckView({ status: 'blocked' })],
    ['its days are over', deckView({ until: null })],
  ])('leads to the start page, which says why, when %s', async (_, deck) => {
    await open(deck);
    expect(router.replace).toHaveBeenCalledExactlyOnceWith('/srs');
    expect(captured).toEqual([]);
  });

  test('is not there on a site without a place for its files', async () => {
    cardOrigin.value = '';
    words.queue = due(1);
    await open(deckView(), reviews(1));
    expect([ours(), server.seen]).toEqual(['w1', []]);
  });

  test('belongs to whoever began it', async () => {
    await review();
    account.userId = '8';
    await nextTick();
    expect(router.replace).toHaveBeenCalledExactlyOnceWith('/srs');
    account.userId = '7';
  });
});

describe('a card that came in a file from Anki', () => {
  const SOUND = 'https://cards.test/d/look.1/taberu.mp3';
  const spoken = () => ankiLook({ fields: ['食べる', 'to eat', '[sound:taberu.mp3]'] });
  /** `w1`, `w2`… each with its design. */
  const cameWith = (count: number, over: Partial<StudyCard> = {}) =>
    due(count).map((card) => ({ ...card, look: spoken(), scene: scene(), ...over }));
  /** One of grammar, or of a whole sentence: it is of no word. */
  const GRAMMAR = 'note:hr3x1kw0.1';
  const ofNoWord = (over: Partial<StudyCard> = {}): StudyCard => {
    const word = {
      id: GRAMMAR,
      headword: '〜てしまう',
      reading: null,
      kana: null,
      furigana: null,
      pitch: [],
      entries: [],
    };
    return studyCard(GRAMMAR, { word: word as never, look: spoken(), scene: null, ...over });
  };
  async function mine(cards: StudyCard[], anki: AnkiDeckCard[] = []) {
    words.queue = cards;
    await open(anki.length > 0 ? deckView() : null, anki);
    await say('ready');
  }
  const menu = () => page.findAll('[data-testid^="study-"]').map((one) => one.attributes('data-testid'));

  test('is on the table as it was there, with its files and its sounds, and nothing of our design', async () => {
    await mine(cameWith(2));
    expect(at('study-frame').attributes('src')).toBe('https://cards.test/d/look.1/card.html');
    expect(drawn()).toMatchObject({
      html: expect.stringMatching(/^<style>.card { color: teal }<\/style><b>食べる<\/b>/),
      bodyClass: expect.stringMatching(/^card card1 /),
      back: false,
    });
    expect(ours()).toBeNull();
    // As Anki does with a deck that says nothing else.
    expect(audio.play).toHaveBeenLastCalledWith([SOUND]);
    await press(' ');
    expect(drawn()).toMatchObject({ html: expect.stringContaining('to eat'), back: true });
    await at('anki-deck-replay').trigger('click');
    // The answer says the question again, and Anki goes on with what is new in it.
    expect(audio.play).toHaveBeenLastCalledWith([SOUND]);
    await press('3');
    await settle(2_000);
    expect(words.saved).toMatchObject([{ key: 'w1:たべる:reading', rating: 3 }]);
    expect(drawn()).toMatchObject({ html: expect.stringContaining('食べる'), back: false });
  });

  test('is one of here for all that is not how it looks', async () => {
    await mine(cameWith(1));
    await press(' ');
    for (const one of ['later', 'suspend', 'restart', 'known', 'ignore', 'open-word', 'to-settings'])
      expect(menu()).toContain(`study-${one}`);
    // What only our design has, by the buttons and by the keys.
    for (const one of ['edit-open', 'another-scene', 'context', 'card-settings'])
      expect(menu()).not.toContain(`study-${one}`);
    for (const key of ['s', 'e', 'c', 'w']) await press(key);
    expect([at('editing').exists(), words.calls.filter((call) => call.includes('/scenes'))]).toEqual([false, []]);
    // Nor what is done in the Anki of whoever has a deck in step.
    expect(at('anki-deck-settings').exists()).toBe(false);
    await at('study-suspend').trigger('click');
    await settle();
    expect(words.bodies['POST /cards/actions']).toMatchObject([{ action: 'suspend', keys: ['w1:たべる:reading'] }]);
  });

  test('of a word they know goes with a press, before its answer', async () => {
    await mine(cameWith(1, { schedule: studyCard().schedule }));
    expect(at('study-known').exists()).toBe(true);
    await press('k');
    expect(words.bodies['POST /cards/actions']).toMatchObject([{ action: 'known' }]);
  });

  test('of no word has nothing that is done with a word', async () => {
    await mine([ofNoWord()]);
    expect(drawn()?.html).toContain('食べる');
    expect(menu()).not.toContain('study-known');
    expect(menu()).not.toContain('study-ignore');
    await press(' ');
    expect(menu()).not.toContain('study-open-word');
    expect(read('study-suspend')).toBe('Suspend');
    for (const key of ['k', 'i']) await press(key);
    expect(words.calls).not.toContain('POST /cards/actions');
    await press('3');
    await settle(2_000);
    expect(words.saved).toMatchObject([{ key: GRAMMAR, rating: 3 }]);
  });

  test('that is forgotten again and again can only be paused', async () => {
    const slipping = { slipping: true, schedule: reviewSchedule({ lapses: 8 }) };
    await mine([ofNoWord(slipping), ...cameWith(1, slipping)]);
    const help = () =>
      at('study-slipping')
        .findAll('button')
        .map((one) => one.text());
    await press(' ');
    expect([at('study-slipping').attributes('aria-label'), help()]).toEqual(['Leech', ['', 'Suspend']]);
    await press('3');
    await press(' ');
    expect(at('study-slipping').attributes('aria-label')).toContain('this word');
    expect(help()).toHaveLength(2);
  });

  test('goes in the same frame as the ones of their Anki, among ours', async () => {
    await mine([...cameWith(1), ...due(2).slice(1)], reviews(1));
    const now = () => [at('study-frame').attributes('src'), drawn()?.html, ours()];
    const seen = [now()];
    for (const _ of [1, 2]) {
      await press(' ');
      await press('3');
      await say('ready');
      seen.push(now());
    }
    const MINE = 'https://cards.test/d/look.1/card.html';
    expect(seen).toEqual([
      [MINE, expect.stringContaining('食べる'), null],
      [`${FILES}card.html`, expect.stringContaining('front 1'), null],
      [`${FILES}card.html`, '', 'w2'],
    ]);
    expect(page.findAll('iframe')).toHaveLength(1);
  });

  test('is drawn once, however much else changes about it', async () => {
    await mine(cameWith(1, { slipping: true, schedule: reviewSchedule({ lapses: 8 }) }));
    const times = () => told.filter(({ type }) => type === 'show').length;
    await press(' ');
    const before = times();
    await at('study-slipping-close').trigger('click');
    expect([at('study-slipping').exists(), times()]).toEqual([false, before]);
  });
});

describe('among the words that are studied here', () => {
  /** Two words and three cards of Anki: 1 w1 2 w2 3. */
  async function mixed(options: Partial<StudyOptions> = {}) {
    words.queue = due(2);
    words.options = options;
    server.settings = settings({ options: options as StudyOptions });
    await open(deckView(), reviews(3), {});
    await say('ready');
  }
  const framed = () => page.find<HTMLElement>('[data-testid="anki-deck-card"]').element;
  async function know() {
    await press(' ');
    await press('3');
  }

  test('one frame draws them all, and waits with nothing in it while there is a word', async () => {
    await mixed();
    const frame = at('study-frame').element;
    expect([drawn()?.html, framed().style.display, ours()]).toEqual([expect.stringContaining('front 1'), '', null]);
    await know();
    expect([drawn()?.html, framed().style.display, ours()]).toEqual(['', 'none', 'w1']);
    // It is in no hurry.
    await settle(5_000);
    expect(at('anki-deck-trouble').exists()).toBe(false);
    await know();
    expect(drawn()).toMatchObject({ html: expect.stringContaining('front 2'), back: false });
    expect([at('study-frame').element === frame, framed().style.display, ours()]).toEqual([true, '', null]);
    await settle(2_000);
    expect(at('anki-deck-trouble').exists()).toBe(true);
  });

  test('its page is there before the first of them comes', async () => {
    words.queue = due(2);
    await open(deckView(), reviews(1), {});
    expect([ours(), at('study-frame').exists()]).toEqual(['w1', true]);
    await settle(5_000);
    await say('ready');
    expect(drawn()?.html).toBe('');
    await know();
    expect(drawn()?.html).toContain('front 1');
    expect(at('anki-deck-trouble').exists()).toBe(false);
  });

  test('the frame of a template of theirs waits in the same way', async () => {
    await mixed({ template: 'kiku' });
    const template = () => page.find('aside');
    expect([template().text(), template().attributes('data-idle')]).toEqual(['w1:たべる:reading', 'true']);
    const one = template().element;
    await know();
    expect([template().text(), template().attributes('data-idle')]).toEqual(['w1:たべる:reading', 'false']);
    await know();
    await know();
    expect([template().text(), template().attributes('data-idle')]).toEqual(['w2:たべる:reading', 'false']);
    expect(template().element).toBe(one);
  });

  test('the sounds that come next are ready, whatever they are of', async () => {
    words.queue = due(2);
    const sounds = { front: ['猫.mp3'], back: [] };
    await open(deckView(), reviews(3, { sounds }), {});
    expect(audio.preload.mock.lastCall?.[0].map(({ key }: { key: string }) => key.split(':')[0])).toEqual(['w1', 'w2']);
    expect(audio.preload.mock.lastCall?.[1].others).toHaveLength(2);
  });

  test('each has what can be done with it, and the keys of the others do nothing', async () => {
    await mixed();
    await press(' ');
    expect([at('anki-deck-replay').exists(), at('study-edit-open').exists()]).toEqual([true, false]);
    for (const key of ['s', 'e', 'x']) await press(key);
    expect([at('editing').exists(), words.calls]).toEqual([false, ['POST /session']]);
    await press('3');
    await press(' ');
    expect([at('anki-deck-replay').exists(), at('study-edit-open').exists()]).toEqual([false, true]);
    await press('e');
    expect(at('editing').exists()).toBe(true);
  });

  test('"Undo" goes back from one to the other', async () => {
    await mixed();
    await know();
    await know();
    await press('u');
    expect(ours()).toBe('w1');
    await press('u');
    expect([ours(), drawn()?.html]).toEqual([null, expect.stringContaining('front 1')]);
  });

  test('all of it is as wide as those cards need, and no wider without them', async () => {
    await mixed();
    const wide = () => at('study-review').classes('is-wide');
    await know();
    expect([ours(), wide()]).toEqual(['w1', true]);
    page.unmount();
    words.queue = due(1);
    await open(null, [], {});
    expect([ours(), wide()]).toEqual(['w1', false]);
  });

  test('all of them are as big as the reader wants', async () => {
    await mixed({ textSize: 'largest' });
    expect(at('study-frame').attributes('style')).toContain('scale(1.3)');
  });

  test('there is one end for all of them', async () => {
    await mixed();
    for (let left = 5; left > 1; left--) await know();
    await settle(2_000);
    expect(router.replace).not.toHaveBeenCalled();
    await know();
    await settle(2_000);
    expect(router.replace).toHaveBeenCalledExactlyOnceWith('/srs');
    expect(captured).toEqual([
      ['study_session_started', { cards: 5, anki: true }],
      ['study_session_finished', { answers: 5 }],
    ]);
  });

  test('a deck without any of Anki brings only its own', async () => {
    words.queue = due(2);
    const own = studyDeck({ id: 1 });
    useStudy().summary.value = summary({ decks: [own, studyDeck({ id: deckWith(5), anki: 5 })] });
    await open(deckView(), reviews(3), { deck: '1' });
    expect(ours()).toBe('w1');
    for (const _ of [1, 2]) await know();
    await settle(2_000);
    expect([words.saved.length, server.seen.filter(({ path }) => path === '/session')]).toEqual([2, []]);
    expect(router.replace).toHaveBeenCalledExactlyOnceWith('/srs');
  });
});

describe('the start page behind a session', () => {
  /** Each time the server worked it out: with an answer, or alone. */
  const asked = () => [
    ...(words.bodies['POST /reviews'] ?? []).filter((body) => (body as { home?: boolean }).home).map(() => 'answer'),
    ...words.calls.filter((call) => call === 'GET ').map(() => 'alone'),
  ];
  const doneThere = () => useStudy().summary.value?.today.answers;
  const know = async () => {
    await press(' ');
    await press('3');
  };
  beforeEach(async () => {
    words.queue = due(20);
    await open(null);
  });

  test('is not worked out in the middle of it, whatever they answer', async () => {
    for (let n = 1; n <= 8; n++) {
      await know();
      await settle(2_000);
    }
    expect([words.saved.length, asked()]).toEqual([8, []]);
  });

  test('is there after a pause, with all they did', async () => {
    await know();
    await know();
    await settle(8_000);
    expect([asked(), doneThere()]).toEqual([['alone'], 2]);
    await settle(60_000);
    expect(asked()).toHaveLength(1);
  });

  test('is there when they get to the button to leave, with the answer that was still here', async () => {
    await know();
    await at('study-exit').trigger('pointerenter');
    await settle();
    expect([asked(), doneThere()]).toEqual([['answer'], 1]);
    // Nothing is new since.
    await at('study-exit').trigger('focus');
    await leave({ path: '/srs' });
    expect(asked()).toHaveLength(1);
  });

  test('has the last answer when they leave at once, though it was being read without it', async () => {
    await know();
    await settle(2_000);
    words.replies['GET '] = 300;
    await at('study-exit').trigger('pointerenter');
    await settle(100);
    await know();
    let isGone = false;
    void leave({ path: '/srs' }).then(() => {
      isGone = true;
    });
    await settle(150);
    expect(isGone).toBe(false);
    await settle(1_000);
    expect([isGone, doneThere()]).toEqual([true, 2]);
  });

  test('does not pass for the one of now without an answer that the server did not take', async () => {
    words.faults['POST /reviews'] = 500;
    await know();
    await at('study-exit').trigger('pointerenter');
    await settle(1_000);
    expect(asked()).toEqual([]);
  });

  test('comes with each of the last answers', async () => {
    for (let n = 1; n <= 17; n++) {
      await know();
      await settle(2_000);
    }
    expect([asked(), doneThere()]).toEqual([['answer', 'answer', 'answer'], 17]);
  });

  test('goes to another page without waiting for it', async () => {
    await know();
    await leave({ path: '/search' });
    expect(asked()).toEqual([]);
  });
});
