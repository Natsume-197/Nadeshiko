// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import { ANKI_RULES, ankiDeckServer, deckCard, deckView, deckWith } from '../../test/anki-deck-server';
import { fetchFrom } from '../../test/fetch-from';
import { DAY, NOON, RULES, reviewSchedule, settings, studyCard, studyDeck } from '../../test/study-fixtures';
import { StudyServer } from '../../test/study-server';
import { deckOutbox } from '~/utils/ankiDeck';
import { type StudyOptions, studyApi } from '~/utils/study';
import { StudyOutbox } from '~/utils/studyQueue';
import { useStudySession } from './useStudySession';

vi.mock('~/utils/reportError', () => ({ reportError: vi.fn() }));
vi.stubGlobal('useRuntimeConfig', () => ({ public: { cardOrigin: 'https://cards.test' } }));

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** Mature cards, in the order Anki has them. */
const reviews = (count: number) =>
  Array.from({ length: count }, (_, index) => deckCard(index + 1, { schedule: reviewSchedule({ dueAt: NOON - DAY }) }));

let server: ReturnType<typeof ankiDeckServer>;
/** The words that are studied here. */
let words: StudyServer;
let pages: Array<{ stop: () => void }> = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOON);
  localStorage.clear();
  server = ankiDeckServer(deckView(), reviews(3));
  words = new StudyServer();
  words.ankiDecks = () => server.state();
  words.theirs = [5, 6].map((anki) => studyDeck({ id: deckWith(anki), anki, sources: [] }));
  vi.stubGlobal('$fetch', (path: string, options?: object) =>
    path.startsWith('/v1/user/study') ? words.fetch(path, options) : fetchFrom(server)(path, options),
  );
});
afterEach(() => {
  for (const page of pages) page.stop();
  pages = [];
  vi.useRealTimers();
});

const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
async function open(part: { deck?: number; hasAnki?: boolean } = { deck: deckWith(5) }) {
  const session = useStudySession({ reader: 7, locale: () => 'en', home: studyApi.home, ...part });
  pages.push(session);
  void session.start();
  await settle();
  const answer = async (rating: 1 | 2 | 3 | 4, ms = 0) => {
    session.reveal();
    session.answer(rating);
    await settle(ms);
  };
  return { ...session, answer, key: () => session.current.value?.key };
}
type Session = Awaited<ReturnType<typeof open>>;
/** Knows all the cards there are, and says which ones came. */
async function answerAll({ status, key, answer }: Session) {
  const seen: Array<string | undefined> = [];
  while (status.value === 'card' && seen.length < 100) {
    seen.push(key());
    await answer(3, 100);
  }
  return seen;
}
const asked = (path: string) => server.seen.filter((request) => request.path === path);

describe('the cards', () => {
  test('come in the order of Anki, each with its own rules, styles and files', async () => {
    const patient = { ...ANKI_RULES, retention: 0.8 };
    server.rules = [ANKI_RULES, patient];
    server.cards[1] = deckCard(2, { rules: 1, schedule: reviewSchedule({ dueAt: NOON - DAY }) });
    const { ankiCard, answer, key } = await open();
    expect(ankiCard.value).toMatchObject({
      key: '1',
      styles: '<style>.card { color: teal }</style>',
      folder: 'https://cards.test/d/pass-1/',
      rules: ANKI_RULES,
    });
    await answer(3);
    expect(ankiCard.value).toMatchObject({ key: '2', rules: patient });
    await answer(3);
    expect(key()).toBe('3');
  });

  test('one that is left for Anki does not come again, and nothing is said of it', async () => {
    const { answer, leave, key, status, dealAgain } = await open();
    leave();
    expect(key()).toBe('2');
    dealAgain();
    await settle();
    expect(key()).toBe('2');
    await answer(3);
    await answer(3);
    await settle(3 * SECOND);
    expect(status.value).toBe('done');
    expect(server.answers.map(({ card }) => card)).toEqual([2, 3]);
  });

  test('there are always enough for a tunnel', async () => {
    server.cards = reviews(60);
    const { answer, progress } = await open();
    await answer(3);
    await answer(3);
    server.fails = () => 0;
    for (let card = 3; card <= 24; card++) await answer(3);
    expect(progress.value).toEqual({ done: 24, total: 60 });
  });
});

describe('the answers', () => {
  test('go with the wait that the button said, which is the one Anki writes', async () => {
    const { previews, reveal, answer } = await open();
    reveal();
    const told = previews.value?.[3];
    await answer(3, 2 * SECOND);
    expect(server.answers).toMatchObject([{ card: 1, rating: 3, reviewedAt: NOON, interval: told?.intervalDays }]);
    expect(told?.intervalDays).toBeGreaterThan(10);

    await answer(1, 2 * SECOND);
    // Seconds, below zero, while the card is in its steps.
    expect(server.answers[1]).toMatchObject({ card: 2, rating: 1, interval: -600 });
  });

  test('go on the quiet days of their deck, and each one counts for the next', async () => {
    server.cards = reviews(12);
    const today = studyDayOf(NOON, RULES.timeZone, RULES.dayStartHour);
    // These cards can go from the 15th to the 20th day.
    const quiet = [16, 18];
    server.load = { 5: Array.from({ length: 90 }, (_, days) => [today + days, quiet.includes(days) ? 0 : 40]) };
    const { answer } = await open();
    for (let n = 0; n < 12; n++) await answer(3);
    await settle(3 * SECOND);
    const given = server.answers.map(({ interval }) => interval);
    expect(quiet.map((days) => given.filter((one) => one === days).length)).toEqual([6, 6]);
  });

  test('a card in a step of minutes comes back today, and one in a step of a day does not', async () => {
    server.rules = [{ ...ANKI_RULES, relearningSteps: [5, 24 * 60] }];
    const { answer, key, status, ankiDeck } = await open();
    await answer(1);
    await answer(3);
    await answer(3);
    expect(key()).toBe('1');
    await answer(3, 6 * SECOND);
    expect([status.value, ankiDeck.value?.decks[0]?.counts.later]).toEqual(['done', 0]);
  });

  test('wait on the device apart from those of the study area, and go out the next time', async () => {
    const waiting = () => Object.keys(localStorage).filter((key) => key.includes('outbox'));
    server.fails = (_method, path) => (path === '/reviews' ? 0 : undefined);
    const { answer, stop, unsent, offline } = await open();
    await answer(3, 2 * SECOND);
    expect([unsent.value, offline.value]).toEqual([1, true]);
    stop();
    expect(waiting()).toEqual([expect.stringMatching(/^nd-anki-deck-outbox:7:/)]);

    server.fails = () => undefined;
    const { key } = await open();
    expect(server.answers).toHaveLength(1);
    expect(key()).toBe('2');
    expect(waiting()).toEqual([]);
  });

  test('can go to Anki as soon as the reader stops, at the end or in the middle', async () => {
    const said = () => server.seen.filter(({ path }) => path === '/done').map(({ body }) => body);
    server.cards = reviews(2);
    const first = await open();
    first.stop();
    await settle();
    expect(said()).toEqual([]);

    const { answer, status, stop } = await open();
    await answer(3);
    await answer(3, 3 * SECOND);
    expect([status.value, server.answers.length, said()]).toEqual(['done', 2, [{ reader: 7 }]]);
    stop();
    await settle();
    expect(said()).toHaveLength(1);

    server.cards = reviews(2);
    server.answers = [];
    const second = await open();
    await second.answer(3);
    second.stop();
    await settle();
    // The answer goes first, or Anki would come for nothing.
    expect(server.seen.slice(-2).map(({ path }) => path)).toEqual(['/reviews', '/done']);
  });

  test('can go too while the page is out of sight, and wait again if the reader goes on', async () => {
    const said = () => server.seen.filter(({ path }) => path === '/done').length;
    const seen = vi.spyOn(document, 'visibilityState', 'get');
    const look = async (state: 'hidden' | 'visible') => {
      seen.mockReturnValue(state);
      document.dispatchEvent(new Event('visibilitychange'));
      await settle();
    };
    server.cards = reviews(6);
    const { answer, stop } = await open();
    await answer(3);
    await look('hidden');
    await look('visible');
    await look('hidden');
    expect(said()).toBe(1);
    await look('visible');
    await answer(3, 3 * SECOND);
    expect(said()).toBe(1);
    // This one has not gone yet. It says so itself, because the page may be closing.
    await answer(3);
    await look('hidden');
    const sent = server.seen.filter(({ path }) => path === '/reviews').map(({ body }) => body as { done: boolean });
    expect(sent.map(({ done }) => done)).toEqual([true, false, true]);
    expect(said()).toBe(2);
    stop();
    await look('hidden');
    expect(said()).toBe(2);
    seen.mockRestore();
  });

  test('wait here, and nobody says that the reader has stopped, while they can’t be sent', async () => {
    server.fails = (_method, path) => (path === '/reviews' ? 0 : undefined);
    const { answer, stop } = await open();
    await answer(3);
    stop();
    await settle();
    expect(server.seen.some(({ path }) => path === '/done')).toBe(false);
  });

  test('to a deck that is not here any more end the session', async () => {
    const { answer, status, ankiDeck } = await open();
    server.deck = null;
    await answer(3, 2 * SECOND);
    expect([status.value, ankiDeck.value?.decks]).toEqual(['done', []]);
    expect(deckOutbox(7).size).toBe(0);
  });
});

describe('undo', () => {
  test('takes back an answer that Anki has not come for', async () => {
    const { answer, undo, key, tooLate } = await open();
    await answer(1, 2 * SECOND);
    await undo();
    await settle(2 * SECOND);
    expect([key(), server.answers, tooLate.value]).toEqual(['1', [], false]);
  });

  test('that comes too late leaves the answer in Anki, says so, and goes on with the next card', async () => {
    const { answer, undo, key, tooLate, revealed } = await open();
    await answer(3, 2 * SECOND);
    server.taken.add(server.answers[0]?.clientId ?? '');
    await undo();
    expect([key(), revealed.value]).toEqual(['1', false]);
    await settle(2 * SECOND);
    expect([key(), revealed.value, tooLate.value]).toEqual(['2', false, true]);
    // Nor does it hold back the ones after it.
    await answer(3, 2 * SECOND);
    expect(server.answers.map(({ card }) => card)).toEqual([1, 2]);
    expect(tooLate.value).toBe(false);
  });

  test('that comes too late for a card answered again leaves both answers', async () => {
    const { answer, undo, key } = await open();
    await answer(3, 2 * SECOND);
    server.taken.add(server.answers[0]?.clientId ?? '');
    await undo();
    await answer(1, 2 * SECOND);
    expect(server.answers.map(({ card, rating }) => [card, rating])).toEqual([
      [1, 3],
      [1, 1],
    ]);
    expect(key()).toBe('2');
  });
});

describe('the end', () => {
  test('has what the server says of the deck', async () => {
    server.cards = reviews(1);
    const { answer, status, ankiDeck } = await open();
    await answer(3, SECOND);
    expect(status.value).toBe('done');
    expect(ankiDeck.value?.decks[0]).toMatchObject({ waiting: 1, counts: { due: 0, fresh: 0, later: 0, done: 1 } });
  });

  test.each(['paused', 'asked', 'blocked'] as const)('comes at once when the deck is %s', async (status) => {
    server.deck = deckView({ status });
    const session = await open();
    expect([session.status.value, session.ankiDeck.value?.decks[0]?.status]).toEqual(['done', status]);
  });

  test('comes when the last day that Anki sent went by with the page open', async () => {
    const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const { status, ankiDeck } = await open();
    document.dispatchEvent(new Event('visibilitychange'));
    await settle(12 * 60 * MINUTE);
    server.deck = deckView({ until: null });
    server.cards = [];
    visible.mockRestore();
    document.dispatchEvent(new Event('visibilitychange'));
    await settle(SECOND);
    expect([status.value, ankiDeck.value?.decks[0]?.until]).toEqual(['done', null]);
  });
});

describe('with the words that are studied here', () => {
  const key = (n: number) => `${n}:たべる:reading`;
  const due = (count: number) =>
    Array.from({ length: count }, (_, n) =>
      studyCard(key(n + 1), { schedule: reviewSchedule({ dueAt: NOON - DAY + n }) }),
    );
  /** `w1` is one of ours, and `1` one of Anki's. */
  const short = (keys: Array<string | undefined>) => keys.map((one) => one?.replace(/^(\d+):.*/, 'w$1')).join(' ');

  beforeEach(() => {
    words.queue = due(3);
    server.cards = reviews(9);
  });

  test('all come in one session, each in its order and spread over the others', async () => {
    const session = await open({});
    expect(session.progress.value).toEqual({ done: 0, total: 12 });
    const next = session.nextCards(4).map((card) => card.key);
    expect(short(await answerAll(session))).toBe('1 w1 2 3 4 w2 5 6 7 w3 8 9');
    expect(short(next)).toBe('w1 2 3 4');
    expect(session.progress.value).toEqual({ done: 12, total: 12 });
    expect(server.answers.map(({ card }) => card)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(short(words.saved.map((saved) => saved.key))).toBe('w1 w2 w3');
  });

  test('the ones there are many of come in parts, and the others wait among all of them', async () => {
    words.queue = due(2);
    server.cards = reviews(50);
    const session = await open({});
    expect(session.progress.value.total).toBe(52);
    const seen = short(await answerAll(session)).split(' ');
    expect(seen).toHaveLength(52);
    // A quarter and three quarters of the way.
    expect([seen.indexOf('w1'), seen.indexOf('w2')]).toEqual([12, 38]);
  });

  test('one that fails comes back when its minutes are up, whatever comes then', async () => {
    const session = await open({});
    await session.answer(1);
    await session.answer(1);
    vi.setSystemTime(NOON + 11 * MINUTE);
    await session.answer(3);
    expect(session.key()).toBe('1');
    await session.answer(3);
    expect(short([session.key()])).toBe('w1');
  });

  test('one button takes back the last answer, of either', async () => {
    const session = await open({});
    await session.answer(3);
    await session.answer(3);
    await session.answer(3);
    expect(short([session.key()])).toBe('3');
    const back = async () => {
      await session.undo();
      return short([session.key()]);
    };
    expect([await back(), await back(), await back()]).toEqual(['2', 'w1', '1']);
    await settle(2 * SECOND);
    expect([server.answers, words.saved]).toEqual([[], []]);
    expect(short(await answerAll(session))).toBe('1 w1 2 3 4 w2 5 6 7 w3 8 9');
  });

  test('the most answers they want in a day are of the ones here: Anki has a limit of its own', async () => {
    words.rooms = { 1: 2 };
    const session = await open({});
    expect(session.progress.value.total).toBe(11);
    expect(
      short(await answerAll(session))
        .split(' ')
        .filter((one) => one.startsWith('w')),
    ).toEqual(['w1', 'w2']);
  });

  test('the settings come with either', async () => {
    const theirs = settings({ options: { buttons: 4, restEvery: 2 } as StudyOptions });
    server.settings = theirs;
    words.fault = 503;
    const session = await open();
    expect(session.settings.value?.options.buttons).toBe(4);
    await session.answer(3);
    await session.answer(3);
    expect(session.status.value).toBe('rest');
  });

  test('without a deck they are asked about it once', async () => {
    server.deck = null;
    words.queue = due(30);
    const session = await open({});
    expect(session.progress.value.total).toBe(30);
    expect(session.hasAnki()).toBe(false);
    expect(await answerAll(session)).toHaveLength(30);
    expect(asked('/session')).toHaveLength(1);
  });

  test('those of a deck that has none of theirs come alone', async () => {
    words.queue = due(1);
    const alone = await open({ deck: 1, hasAnki: false });
    expect([alone.progress.value.total, alone.hasAnki()]).toEqual([1, false]);
    expect(asked('/session')).toEqual([]);
    // Who comes straight to the page does not know it yet.
    const session = await open({ deck: 1 });
    expect([session.progress.value.total, session.hasAnki()]).toEqual([1, false]);
  });

  test('one of theirs can have words that are studied here besides', async () => {
    words.queue = due(3).map((card) => ({ ...card, deck: deckWith(5) }));
    const session = await open();
    expect(session.progress.value.total).toBe(12);
    expect(short(await answerAll(session))).toBe('1 w1 2 3 4 w2 5 6 7 w3 8 9');
    await settle(SECOND);
    expect(session.status.value).toBe('done');
  });

  describe('with several decks', () => {
    beforeEach(() => {
      server.decks = [deckView(), deckView({ id: 6, name: 'Core' })];
      server.cards = [
        ...reviews(2),
        ...reviews(2).map((card) => ({ ...card, id: card.id + 60, deck: 6, pass: 'pass-6' })),
      ];
    });

    test('all of them come together, and each answer says whose it is', async () => {
      const session = await open({});
      expect(await answerAll(session)).toHaveLength(7);
      expect(server.answers.map(({ card, deck }) => [card, deck])).toEqual([
        [1, 5],
        [2, 5],
        [61, 6],
        [62, 6],
      ]);
      expect(session.ankiDeck.value?.decks.map(({ waiting }) => waiting)).toEqual([2, 2]);
    });

    test('one of them can be studied alone, with its own files', async () => {
      const session = await open({ deck: deckWith(6) });
      expect(session.ankiCard.value?.folder).toBe('https://cards.test/d/pass-6/');
      expect(await answerAll(session)).toEqual(['61', '62']);
      await settle(SECOND);
      expect(session.status.value).toBe('done');
      expect(asked('/session').every(({ body }) => (body as { deck: number }).deck === deckWith(6))).toBe(true);
    });

    test('one that is paused does not stop the others', async () => {
      server.decks = [deckView({ status: 'paused' }), deckView({ id: 6 })];
      const session = await open({});
      expect([session.progress.value.total, session.hasAnki()]).toEqual([5, true]);
    });
  });

  describe('when one of the two does not reply', () => {
    test('the session goes on with the others, and has them as soon as it does', async () => {
      server.fails = () => 503;
      const session = await open({});
      expect([session.progress.value.total, session.offline.value]).toEqual([3, false]);
      await session.answer(3, 2 * SECOND);
      expect([short([session.key()]), session.offline.value]).toEqual(['w2', false]);
      server.fails = () => undefined;
      await session.answer(3);
      expect(session.progress.value.total).toBe(12);
      expect(await answerAll(session)).toHaveLength(10);
    });

    test('nor do those of Anki wait for the ones here', async () => {
      words.fault = 503;
      const session = await open({});
      expect([session.key(), session.progress.value.total]).toEqual(['1', 9]);
      await session.answer(3, 2 * SECOND);
      expect(server.answers).toHaveLength(1);
      words.fault = null;
      await session.answer(3);
      expect(session.progress.value.total).toBe(12);
    });

    test('an answer that waits holds back none of the other', async () => {
      const session = await open({});
      server.fails = (_method, path) => (path === '/reviews' ? 503 : undefined);
      await session.answer(3);
      await session.answer(3, 2 * SECOND);
      expect([words.saved.length, session.unsent.value, session.offline.value]).toEqual([1, 1, true]);
      server.fails = () => undefined;
      await settle(3 * SECOND);
      expect([server.answers.length, session.unsent.value, session.offline.value]).toEqual([1, 0, false]);
    });

    test('neither of them is an error, until one is back', async () => {
      server.fails = () => 503;
      words.fault = 503;
      const session = await open({});
      expect(session.status.value).toBe('error');
      server.fails = () => undefined;
      await session.start();
      await settle();
      expect([session.status.value, session.key()]).toEqual(['card', '1']);
    });
  });

  test('the answers of both wait on this device, each for its own server', async () => {
    const session = await open({});
    server.fails = () => 0;
    words.fault = 'offline';
    await session.answer(3);
    await session.answer(3, 2 * SECOND);
    expect([session.unsent.value, session.offline.value]).toEqual([2, true]);
    session.stop();
    expect([deckOutbox(7).size, new StudyOutbox(7).size]).toEqual([1, 1]);

    server.fails = () => undefined;
    words.fault = null;
    const again = await open({});
    expect([server.answers.length, words.saved.length, again.progress.value.total]).toEqual([1, 1, 10]);
  });
});
