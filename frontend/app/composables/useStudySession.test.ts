// @vitest-environment happy-dom
import { ref } from 'vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  ankiLook,
  cardOfTheirs,
  DAY,
  NOON,
  reviewSchedule,
  RULES,
  scene,
  schedule,
  settings,
  studyCard,
  summary,
} from '../../test/study-fixtures';
import { type StudyCard, studyApi } from '~/utils/study';
import { keepOfflineFor } from '~/utils/studyDevice';
import { savePlan } from '~/utils/studyOffline';
import { StudyOutbox } from '~/utils/studyQueue';
import { stubCaches } from '../../test/browser-caches';
import { StudyServer } from '../../test/study-server';
import { useDayShare } from './useDayShare';
import type { FirstCards } from './useFirstCards';
import { useStudySession } from './useStudySession';

vi.mock('~/utils/reportError', () => ({ reportError: vi.fn() }));
const site: { cardOrigin?: string } = {};
vi.stubGlobal('useRuntimeConfig', () => ({ public: site }));
vi.mock('~/utils/studyOffline', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/utils/studyOffline')>()),
  // The pictures and the sound have tests of their own.
  withKeptMedia: async (_reader: number, card: StudyCard) => ({ ...card, note: 'its picture is from here' }),
}));

let server: StudyServer;
const sessions: Array<ReturnType<typeof useStudySession>> = [];
function open({ reader = 7, ahead, first }: { reader?: number; ahead?: number; first?: FirstCards } = {}) {
  const session = useStudySession({ reader, locale: () => 'en', ahead, first, home: studyApi.home });
  sessions.push(session);
  return session;
}
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const key = (n: number) => `${n}:たべる:reading`;
/** Cards due today, `0:…` first. */
const due = (count: number) =>
  Array.from({ length: count }, (_, n) => studyCard(key(n), { schedule: reviewSchedule({ dueAt: NOON - DAY + n }) }));

type Session = ReturnType<typeof useStudySession>;
function answer(session: Session, rating: 1 | 2 | 3 | 4) {
  session.reveal();
  session.answer(rating);
}
/** Knows every card until there is none, and says which ones it saw. */
async function answerAll(session: Session, every = 100) {
  const seen: string[] = [];
  for (let n = 0; n < 200 && session.status.value === 'card'; n++) {
    seen.push(session.current.value?.key ?? '');
    answer(session, 3);
    await settle(every);
  }
  return seen;
}
const kept = (answers = server.saved) => answers.map((saved) => [saved.key, saved.rating]);

function hide() {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
}
function comeBack() {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
}
async function away(minutes: number) {
  hide();
  await settle(minutes * 60_000);
  comeBack();
  await settle(100);
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOON });
  localStorage.clear();
  stubCaches();
  server = new StudyServer();
  vi.stubGlobal('$fetch', server.fetch);
});
afterEach(() => {
  for (const session of sessions.splice(0)) session.stop();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('answering', () => {
  test('the bar resumes, holds steady as the supply changes and fills only at the end', async () => {
    const progress = ref({ done: 5, total: 10 });
    const over = ref(false);
    const share = useDayShare({
      isLoading: () => false,
      isOver: () => over.value,
      progress: () => progress.value,
    });
    expect(share.value).toBe(0.5);
    for (const total of [9, 12]) {
      progress.value = { done: 5, total };
      await settle();
      expect(share.value).toBe(0.5);
    }
    progress.value = { done: 6, total: 12 };
    await settle();
    expect(share.value).toBeGreaterThan(0.5);
    progress.value = { done: 5, total: 12 };
    await settle();
    expect(share.value).toBe(0.5);
    progress.value = { done: 6, total: 6 };
    await settle();
    expect(share.value).toBeLessThan(1);
    over.value = true;
    expect(share.value).toBe(1);
  });

  test('the next card shows at once, and the answer is sent a moment later', async () => {
    server.queue = due(3);
    const session = open();
    await session.start();
    expect(session.current.value?.key).toBe(key(0));
    await settle(4000);
    session.reveal();
    expect(session.previews.value?.[1].state).toBe('relearning');
    session.answer(3);
    expect(session.current.value?.key).toBe(key(1));
    expect(session.revealed.value).toBe(false);
    expect(server.saved).toEqual([]);

    await settle(1500);
    expect(server.saved).toMatchObject([
      { key: key(0), rating: 3, durationMs: 4000, reviewedAt: NOON + 4000, segment: 'scene-1' },
    ]);
    expect(session.progress.value).toEqual({ done: 1, total: 3 });
  });

  test('what is left is told as in Anki, the cards that are still on the server too', async () => {
    const fresh = Array.from({ length: 4 }, (_, n) => studyCard(key(20 + n)));
    server.queue = [...due(14), ...fresh];
    const session = open();
    await session.start();
    expect(session.left.value).toEqual({ fresh: 4, learning: 0, reviews: 14 });
    expect(session.kind.value).toBe('reviews');
    answer(session, 1);
    expect(session.left.value).toEqual({ fresh: 4, learning: 1, reviews: 13 });
    answer(session, 3);
    expect(session.left.value).toEqual({ fresh: 4, learning: 1, reviews: 12 });
    await session.undo();
    await session.undo();
    expect(session.left.value).toEqual({ fresh: 4, learning: 0, reviews: 14 });
  });

  test('nothing is answered before the answer shows', async () => {
    server.queue = due(2);
    const session = open();
    await session.start();
    session.answer(3);
    expect(session.current.value?.key).toBe(key(0));
    expect(session.unsent.value).toBe(0);
  });

  test('a word not known comes back at the end, and the day ends once it is known', async () => {
    server.queue = due(2);
    const session = open();
    await session.start();
    answer(session, 1);
    answer(session, 3);
    expect(session.current.value).toMatchObject({ key: key(0), schedule: { state: 'relearning', lapses: 1 } });
    answer(session, 3);
    await settle();
    expect(session.status.value).toBe('done');
    expect(server.saved.map((saved) => [saved.key, saved.rating])).toEqual([
      [key(0), 1],
      [key(1), 3],
      [key(0), 3],
    ]);
    expect(session.summary.value?.today.answers).toBe(3);
  });

  test('more cards are asked for before the hand runs out, without repeating any', async () => {
    server.queue = due(15);
    const session = open();
    await session.start();
    expect(await answerAll(session)).toEqual(Array.from({ length: 15 }, (_, n) => key(n)));
    expect(server.saved).toHaveLength(15);
  });

  test('many words in their learning minutes do not hide the reviews that come after them', async () => {
    const learning = Array.from({ length: 24 }, (_, n) =>
      studyCard(`9${n}:たべる:reading`, { schedule: schedule({ state: 'learning', reps: 1, dueAt: NOON + 600_000 }) }),
    );
    server.queue = [...learning, ...due(30)];
    const session = open();
    await session.start();
    await settle();
    // The words of a few minutes ago come when there is nothing else.
    const seen = await answerAll(session);
    expect(seen.slice(0, 30)).toEqual(Array.from({ length: 30 }, (_, n) => key(n)));
    expect(new Set(seen).size).toBe(54);
    expect(session.status.value).toBe('done');
  });

  test.each([
    [20, 'card'],
    [5, 'done'],
    [0, 'done'],
  ] as const)(
    'a failed word comes up to %i minutes before its time with nothing else left',
    async (learnAhead, now) => {
      server.options = { learnAhead };
      server.queue = due(1);
      const session = open();
      await session.start();
      answer(session, 1);
      await settle();
      expect(session.status.value).toBe(now);
    },
  );

  test('failing hundreds of words in one sitting does not stop the next ones from coming', async () => {
    server.queue = due(230);
    const session = open();
    await session.start();
    const failed = new Set<string>();
    for (let n = 0; n < 600 && session.status.value === 'card'; n++) {
      const card = session.current.value?.key ?? '';
      answer(session, failed.has(card) ? 3 : 1);
      failed.add(card);
      await settle(100);
    }
    expect([session.status.value, failed.size]).toEqual(['done', 230]);
  });

  describe('when a failed word takes a place of the day each time', () => {
    test('the last review leaves it to the word, and Undo gives it back', async () => {
      server.queue = due(5);
      server.rooms = { 1: 5 };
      const session = open();
      await session.start();
      expect(session.left.value).toEqual({ fresh: 0, learning: 0, reviews: 5 });
      answer(session, 1);
      expect(session.left.value).toEqual({ fresh: 0, learning: 1, reviews: 3 });
      await session.undo();
      expect(session.left.value).toEqual({ fresh: 0, learning: 0, reviews: 5 });

      answer(session, 1);
      answer(session, 1);
      expect(session.left.value).toEqual({ fresh: 0, learning: 2, reviews: 1 });
      // One answer more, and there is room for nothing but the words that come back.
      expect(await answerAll(session)).toEqual([key(2), key(0), key(1)]);
      expect([session.status.value, server.saved.length]).toEqual(['done', 5]);
    });

    test('what other devices did takes places too, and what is on its way takes one only', async () => {
      server.queue = due(30);
      server.rooms = { 1: 15 };
      const session = open();
      await session.start();
      for (let n = 0; n < 7; n++) answer(session, 3);
      // More cards are on their way, from a server that has not heard of these answers.
      await settle();
      expect(session.left.value.reviews).toBe(8);
      await settle(2000);
      server.rooms = { 1: 12 };
      answer(session, 3);
      await settle();
      // Five, for a server that has not heard of the last answer yet.
      expect(session.left.value.reviews).toBe(5);
      expect(await answerAll(session)).toHaveLength(5);
    });

    test('each deck has its own room', async () => {
      const other = (cards: StudyCard[]) => cards.map((card, n) => ({ ...card, key: key(40 + n), deck: 2 }));
      server.queue = [...due(3), ...other(due(3))];
      server.rooms = { 1: 3 };
      const session = open();
      await session.start();
      expect(session.left.value.reviews).toBe(6);
      answer(session, 1);
      // One answered, and one of its deck that leaves its place to it. The other deck has no limit.
      expect(session.left.value).toEqual({ fresh: 0, learning: 1, reviews: 4 });
      expect(await answerAll(session)).toEqual([key(1), key(40), key(41), key(42), key(0)]);
    });

    test('the ones still on the server count for their deck', async () => {
      server.queue = [...due(20), ...due(3).map((card, n) => ({ ...card, key: key(40 + n), deck: 2 }))];
      server.rooms = { 1: 20 };
      const session = open();
      await session.start();
      expect(session.left.value.reviews).toBe(23);
      answer(session, 1);
      expect(session.left.value).toEqual({ fresh: 0, learning: 1, reviews: 21 });
    });

    test('the ones that did not fit come when the reader goes on with tomorrow', async () => {
      server.queue = due(3);
      server.rooms = { 1: 3 };
      server.tomorrow = [studyCard(key(9), { schedule: reviewSchedule({ dueAt: NOON + DAY }) })];
      const session = open();
      await session.start();
      answer(session, 1);
      expect(await answerAll(session)).toEqual([key(1), key(0)]);
      expect(session.status.value).toBe('done');
      server.rooms = { 1: 6 };
      const tomorrow = open({ ahead: 20_522 });
      await tomorrow.start();
      expect(await answerAll(tomorrow)).toEqual([key(2), key(9)]);
    });
  });

  test('it stops for a rest after as many cards as the reader wants, while there are more', async () => {
    server.options = { restEvery: 2 };
    server.queue = due(4);
    const session = open();
    await session.start();
    answer(session, 3);
    expect(session.status.value).toBe('card');
    answer(session, 1);
    expect(session).toMatchObject({
      status: { value: 'rest' },
      restReason: { value: 'stretch' },
      current: { value: null },
    });
    expect(session.progress.value).toEqual({ done: 1, total: 4 });

    // The answer that led here can be taken back, and the next one leads here again.
    await session.undo();
    expect(session.current.value?.key).toBe(key(1));
    answer(session, 3);
    expect(session.status.value).toBe('rest');
    session.goOn();
    expect(session.current.value?.key).toBe(key(2));
    answer(session, 3);
    answer(session, 3);
    await settle();
    expect(session.status.value).toBe('done');
    session.goOn();
    expect(session.status.value).toBe('done');
  });

  describe('finishing early', () => {
    test('brings only the words already begun, and leaves the rest for when they come back', async () => {
      server.queue = due(14);
      const session = open();
      await session.start();
      answer(session, 3);
      expect(session.canWrapUp.value).toBe(false);
      answer(session, 1);
      answer(session, 1);
      expect(session.canWrapUp.value).toBe(true);

      session.wrapUp();
      // The card in front of them, and the two that they failed.
      expect(session.current.value?.key).toBe(key(3));
      expect(session.toWrapUp.value).toBe(3);
      answer(session, 3);
      expect(session.current.value?.key).toBe(key(1));
      expect(session.toWrapUp.value).toBe(2);
      answer(session, 3);
      answer(session, 3);
      await settle(2_000);
      expect(session.status.value).toBe('done');
      expect(server.saved).toHaveLength(6);
      expect(session.summary.value?.counts.due).toBe(10);

      const later = open();
      await later.start();
      expect(await answerAll(later)).toEqual(Array.from({ length: 10 }, (_, n) => key(n + 4)));
    });

    test('one that fails again keeps coming until it is known, and the last answer can be taken back', async () => {
      server.queue = due(5);
      const session = open();
      await session.start();
      answer(session, 1);
      session.wrapUp();
      answer(session, 1);
      expect(session.toWrapUp.value).toBe(2);
      answer(session, 3);
      answer(session, 1);
      expect(session.current.value?.key).toBe(key(1));
      answer(session, 3);
      await settle();
      expect(session.status.value).toBe('done');
      await session.undo();
      expect(session).toMatchObject({ status: { value: 'card' }, isWrappingUp: { value: true } });
      answer(session, 3);
      await settle();
      expect(session.status.value).toBe('done');
    });

    test('they can change their mind, and nothing is lost', async () => {
      server.queue = due(4);
      const session = open();
      await session.start();
      answer(session, 1);
      session.wrapUp();
      session.wrapUp();
      expect(await answerAll(session)).toEqual([key(1), key(2), key(3), key(0)]);
      expect(session.status.value).toBe('done');
    });

    test('is not offered when what is left is just that', async () => {
      server.queue = due(2);
      const session = open();
      await session.start();
      answer(session, 1);
      expect(session.canWrapUp.value).toBe(false);
    });

    test('a break or a round does not stop it halfway', async () => {
      server.options = { restEvery: 2 };
      server.queue = due(6);
      const session = open();
      await session.start();
      answer(session, 1);
      session.wrapUp();
      answer(session, 3);
      expect(session.current.value?.key).toBe(key(0));
      answer(session, 3);
      await settle();
      expect(session.status.value).toBe('done');
    });
  });

  test('whoever stops has everything saved, and after a while finds what is left by then', async () => {
    server.options = { restEvery: 1 };
    server.queue = due(4);
    const session = open();
    await session.start();
    answer(session, 3);
    await settle();
    expect(session).toMatchObject({ status: { value: 'rest' }, unsent: { value: 0 } });
    expect(server.saved).toHaveLength(1);
    // The next two, on the phone.
    server.queue = due(4).slice(3);
    await settle(5 * 60_000);
    session.goOn();
    await settle();
    expect(session.current.value?.key).toBe(key(3));
  });

  test('with nobody there it waits, and the card has no answer', async () => {
    server.queue = due(2);
    const session = open();
    await session.start();
    session.reveal();
    session.waitForReader();
    expect(session).toMatchObject({ status: { value: 'rest' }, restReason: { value: 'away' }, unsent: { value: 0 } });
    session.goOn();
    expect([session.current.value?.key, session.revealed.value]).toEqual([key(0), false]);
    expect(await answerAll(session)).toEqual([key(0), key(1)]);
  });

  test('time spent in another tab does not count', async () => {
    server.queue = due(1);
    const session = open();
    await session.start();
    await settle(3000);
    hide();
    await settle(60_000);
    comeBack();
    await settle(2000);
    answer(session, 3);
    await settle();
    expect(server.saved[0]?.durationMs).toBe(5000);
  });

  test('a device whose clock is wrong still answers at the server’s time', async () => {
    server.queue = due(1);
    const respond = server.fetch;
    vi.stubGlobal('$fetch', async (...args: Parameters<typeof respond>) => {
      const answered = await respond(...args);
      return 'now' in answered ? { ...answered, now: NOON - DAY } : answered;
    });
    const session = open();
    await session.start();
    answer(session, 3);
    await settle();
    expect(server.saved[0]?.reviewedAt).toBe(NOON - DAY);
  });
});

describe('begun with the cards that the start page has', () => {
  test('the first one is on the table without asking for anything', async () => {
    server.queue = due(4);
    const reply = await studyApi.session({ have: [], decks: [], apart: [], limit: 12, reserve: 8, soon: 12 }, 'en', 7);
    server.calls = [];
    const session = open({ first: { words: async (here) => (here.length === 0 ? reply : null) } });
    await session.start();
    expect([session.current.value?.key, session.progress.value.total, server.calls]).toEqual([key(0), 4, []]);
    expect(await answerAll(session)).toHaveLength(4);
  });

  test('those answered here before, and still to be sent, are told', async () => {
    server.queue = due(2);
    const before = open();
    await before.start();
    server.faults['POST /reviews'] = 503;
    answer(before, 3);
    before.stop();
    await settle();
    const words = vi.fn(async () => null);
    const session = open({ first: { words } });
    await session.start();
    expect(words).toHaveBeenCalledWith([key(0)]);
    expect(session.current.value?.key).toBe(key(1));
  });
});

describe('the end', () => {
  test('waits for the answers on their way, so what was done is all there', async () => {
    server.queue = due(4);
    server.delays['POST /reviews'] = 400;
    const session = open();
    await session.start();
    for (let n = 0; n < 3; n++) answer(session, 3);
    await settle(1600);
    answer(session, 3);
    await settle(1000);
    expect([session.status.value, session.unsent.value]).toEqual(['done', 0]);
    expect(session.summary.value?.today.answers).toBe(4);
  });

  test('a server that takes its time does not hold it back, and the numbers come when they can', async () => {
    server.queue = due(1);
    server.delays['GET '] = 9_000;
    const session = open();
    await session.start();
    answer(session, 3);
    await settle(2_000);
    expect(session.status.value).toBe('waiting');
    await settle(4_000);
    expect([session.status.value, session.summary.value]).toEqual(['done', null]);
    await settle(4_000);
    expect(session.summary.value?.today.answers).toBe(1);
  });

  test('answers that arrive after it are counted too', async () => {
    server.queue = due(2);
    const session = open();
    await session.start();
    server.faults['POST /reviews'] = 503;
    answer(session, 3);
    answer(session, 3);
    await settle(100);
    expect([session.status.value, session.unsent.value, session.summary.value?.today.answers]).toEqual(['done', 2, 0]);
    server.faults = {};
    await settle(10_000);
    expect([session.unsent.value, session.summary.value?.today.answers]).toEqual([0, 2]);
  });

  test('numbers asked for before the last answers arrived are asked for again', async () => {
    server.queue = due(1);
    server.delays['POST /reviews'] = 6_000;
    server.replies['GET '] = 2_000;
    const session = open();
    await session.start();
    answer(session, 3);
    await settle(20_000);
    expect([session.status.value, session.summary.value?.today.answers]).toEqual(['done', 1]);
  });

  test('never has the numbers of an earlier one', async () => {
    server.queue = due(1);
    const session = open();
    await session.start();
    answer(session, 1);
    answer(session, 3);
    await settle(100);
    expect(session.summary.value?.today.answers).toBe(2);
    server.fault = 'offline';
    await session.undo();
    answer(session, 3);
    await settle(100);
    expect([session.status.value, session.summary.value]).toEqual(['done', null]);
    server.fault = null;
    window.dispatchEvent(new Event('online'));
    await settle(100);
    expect(session.summary.value?.today.answers).toBe(2);
  });

  test('new words that waited for the reviews to be done come before it', async () => {
    server.queue = due(11);
    server.held = { above: 5, cards: Array.from({ length: 10 }, (_, n) => studyCard(`7${n}:たべる:reading`)) };
    const session = open();
    await session.start();
    expect(session.progress.value).toEqual({ done: 0, total: 21 });
    await answerAll(session);
    expect(session.status.value).toBe('done');
    expect(session.progress.value).toEqual({ done: 21, total: 21 });
    expect(server.saved).toHaveLength(21);
  });

  test('and they come at once, though the server is far', async () => {
    server.queue = due(14);
    server.held = { above: 1, cards: Array.from({ length: 30 }, (_, n) => studyCard(`7${n}:たべる:reading`)) };
    const session = open();
    await session.start();
    server.replies = { 'POST /session': 600, 'POST /reviews': 600, 'GET ': 600 };
    const statuses = new Set<string>();
    for (let n = 0; n < 40; n++) {
      statuses.add(session.status.value);
      answer(session, 3);
      await settle(500);
    }
    expect([...statuses]).toEqual(['card']);
    expect(session.progress.value).toEqual({ done: 40, total: 44 });
    await answerAll(session, 500);
    await settle(5_000);
    expect([session.status.value, server.saved.length]).toEqual(['done', 44]);
  });

  test('comes all the same when the server counts words it does not give', async () => {
    server.queue = due(1);
    const session = open();
    await session.start();
    // A word that left the dictionary: due for good, and never dealt.
    const respond = server.fetch;
    vi.stubGlobal('$fetch', async (...args: Parameters<typeof respond>) => {
      const answered = await respond(...args);
      return 'summary' in answered ? { summary: summary({ counts: { ...summary().counts, due: 1 } }) } : answered;
    });
    answer(session, 3);
    await settle(100);
    expect(session.status.value).toBe('done');
    expect(server.calls.filter((call) => call === 'POST /session')).toHaveLength(2);
  });

  test('leaves the last card in sight until the page changes, and nothing else can be done with it', async () => {
    server.queue = due(2);
    server.delays['POST /reviews'] = 400;
    const session = open();
    await session.start();
    for (const wait of [100, 0]) {
      answer(session, 3);
      await settle(wait);
    }
    expect([session.status.value, session.current.value?.key]).toEqual(['waiting', key(1)]);
    answer(session, 1);
    session.act('suspend');
    await settle(1_000);
    expect([session.status.value, session.current.value?.key, server.saved.length]).toEqual(['done', key(1), 2]);
    answer(session, 1);
    await settle(3_000);
    expect(kept()).toEqual([
      [key(0), 3],
      [key(1), 3],
    ]);
    await session.undo();
    expect([session.status.value, session.current.value?.key, session.revealed.value]).toEqual(['card', key(1), false]);
  });

  test('does not leave it there when there is something to say', async () => {
    server.queue = due(1);
    const session = open();
    await session.start();
    server.fault = 'offline';
    answer(session, 3);
    await settle(2_000);
    expect([session.status.value, session.current.value, session.unsent.value]).toEqual(['done', null, 1]);
  });
});

describe('the settings of each deck', () => {
  test('are the ones that its cards go by', async () => {
    const [own, usual] = due(2) as [StudyCard, StudyCard];
    server.queue = [{ ...own, deck: 2 }, usual];
    server.options = { profiles: [{ id: 5, name: 'Reading', look: { front: 'sentence' } }] };
    server.decks = [{ id: 2, settings: { retention: 0.7, profile: 5, learningSteps: [3] } }];
    const session = open();
    await session.start();
    expect(session.cardSettings.value).toMatchObject({ retention: 0.7, options: { front: 'sentence' } });
    expect(session.settings.value).toMatchObject({ retention: 0.9, options: { front: 'word' } });
    session.reveal();
    const wait = session.previews.value?.[3].intervalDays ?? 0;
    session.answer(3);
    expect(session.cardSettings.value).toMatchObject({ retention: 0.9, options: { front: 'word' } });
    session.reveal();
    expect(wait).toBeGreaterThan(session.previews.value?.[3].intervalDays ?? 0);
  });

  test('say whether a word that slips away is paused', async () => {
    const slips = (n: number, deck: number) =>
      studyCard(key(n), { deck, schedule: reviewSchedule({ dueAt: NOON - DAY + n, lapses: 5 }) });
    server.queue = [slips(0, 2), slips(1, 1)];
    server.decks = [{ id: 2, settings: { slipPause: true } }];
    const session = open();
    await session.start();
    answer(session, 1);
    expect(session.lastAction.value).toEqual({ action: 'suspend', word: '食べる' });
    answer(session, 1);
    expect(session.lastAction.value).toBeNull();
  });

  test('a new word tells which deck it goes to, and from where it comes', async () => {
    server.queue = [studyCard(key(0), { deck: 2, source: 31 }), ...due(13).slice(1)];
    const session = open();
    await session.start();
    expect(server.bodies['POST /session']).toMatchObject([{ have: [], decks: [] }]);
    for (let n = 0; n < 8; n++) answer(session, 3);
    await settle(1500);
    expect(server.saved[0]).toMatchObject({ key: key(0), deck: 2, source: 31 });
    // It asks for more with the deck of each one it holds: the server does not know the new ones.
    const [, second] = server.bodies['POST /session'] ?? [];
    const { have, decks } = second as { have: string[]; decks: number[] };
    expect(decks[have.indexOf(key(0))]).toBe(2);
    expect(decks).toHaveLength(have.length);
  });
});

describe('without a connection', () => {
  test('answers wait on the device and are sent in order when it returns', async () => {
    server.queue = due(4);
    const session = open();
    await session.start();
    server.fault = 'offline';
    answer(session, 3);
    answer(session, 1);
    await settle(2000);
    expect(session.offline.value).toBe(true);
    expect(session.unsent.value).toBe(2);
    expect(session.current.value?.key).toBe(key(2));

    server.fault = null;
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(session.offline.value).toBe(false);
    expect(session.unsent.value).toBe(0);
    expect(server.saved.map((saved) => [saved.key, saved.rating])).toEqual([
      [key(0), 3],
      [key(1), 1],
    ]);
  });

  test('it also tries again by itself', async () => {
    server.queue = due(2);
    const session = open();
    await session.start();
    server.fault = 503;
    answer(session, 3);
    await settle(1500);
    expect(session.unsent.value).toBe(1);
    server.fault = null;
    await settle(2000);
    expect(server.saved).toHaveLength(1);
  });

  test('an answer the closed tab could not send goes out first next time, and its card is not asked again', async () => {
    server.queue = due(2);
    const first = open();
    await first.start();
    server.fault = 'offline';
    answer(first, 3);
    first.stop();
    await settle();

    server.fault = null;
    const second = open();
    await second.start();
    expect(server.saved.map((saved) => saved.key)).toEqual([key(0)]);
    expect(second.current.value?.key).toBe(key(1));
  });

  test('a session that ends without a connection still gets its summary later', async () => {
    server.queue = due(1);
    const session = open();
    await session.start();
    server.fault = 'offline';
    answer(session, 3);
    await settle();
    expect(session.status.value).toBe('done');
    expect(session.summary.value).toBeNull();
    server.fault = null;
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(session.summary.value?.today.answers).toBe(1);
  });
});

describe('without a connection, for a while', () => {
  test('answers given while others are on their way go out too, and so do the ones after them', async () => {
    server.queue = due(12);
    server.delays['POST /reviews'] = 2_000;
    const session = open();
    await session.start();
    for (const wait of [1_600, 4_500, 10_000]) {
      answer(session, 3);
      await settle(wait);
    }
    expect([session.status.value, session.unsent.value, server.saved.length]).toEqual(['card', 0, 3]);
  });

  test.each([
    ['nothing gets through', 'offline', 0],
    ['the request for more cards fails a while later', 'offline', 3_000],
    ['the next cards arrive a while later', null, 3_000],
  ] as const)('a card taken back stays until it is answered: %s', async (_name, fault, later) => {
    server.queue = due(13);
    const session = open();
    await session.start();
    server.fault = fault;
    server.delays['POST /session'] = later;
    for (let n = 0; n < 12; n++) answer(session, 3);
    await settle(1000);
    expect(session.status.value).toBe('waiting');
    await session.undo();
    await settle(20_000);
    expect([session.status.value, session.current.value?.key]).toEqual(['card', key(11)]);
    expect(session.revealed.value).toBe(false);
  });

  test('answers go out once the server is back, however fast the reader goes on', async () => {
    server.queue = due(60);
    const session = open();
    await session.start();
    server.faults['POST /reviews'] = 502;
    for (let n = 0; n < 10; n++) {
      answer(session, 3);
      await settle(6_000);
    }
    expect(server.saved).toEqual([]);
    server.faults = {};
    for (let n = 0; n < 10; n++) {
      answer(session, 3);
      await settle(6_000);
    }
    expect(session.unsent.value).toBeLessThanOrEqual(1);
    expect(server.saved.length).toBeGreaterThanOrEqual(19);
  });

  test('they go out by themselves too, with no more cards to ask for', async () => {
    server.queue = due(12);
    const session = open();
    await session.start();
    server.faults['POST /reviews'] = 502;
    answer(session, 3);
    // By now it tries only once a minute.
    await settle(120_000);
    server.faults = {};
    for (let n = 0; n < 10; n++) {
      answer(session, 3);
      await settle(6_000);
    }
    expect(session.status.value).toBe('card');
    expect(server.saved.length).toBeGreaterThanOrEqual(9);
  });

  test('and at once when the next cards arrive, which means the server is back', async () => {
    server.queue = due(13);
    const session = open();
    await session.start();
    server.fault = 'offline';
    for (let n = 0; n < 12; n++) answer(session, 3);
    await settle(150_000);
    server.fault = null;
    await settle(6_000);
    expect([session.status.value, session.unsent.value, server.saved.length]).toEqual(['card', 0, 12]);
  });

  test('it says so for as long as the answers do not arrive, even if the next cards do', async () => {
    server.queue = due(30);
    const session = open();
    await session.start();
    server.faults['POST /reviews'] = 502;
    const said: boolean[] = [];
    watch(session.offline, (offline) => said.push(offline), { flush: 'sync' });
    for (let n = 0; n < 14; n++) {
      answer(session, 3);
      await settle(3_000);
    }
    expect(server.calls.filter((call) => call === 'POST /session').length).toBeGreaterThan(1);
    expect(said).toEqual([true]);
    expect(session.unsent.value).toBe(14);
  });

  test('a request that never ends does not keep the rest from being sent', async () => {
    server.queue = due(3);
    const session = open();
    await session.start();
    const respond = server.fetch;
    // As the browser does with `timeout`: it gives up, without knowing what became of it.
    vi.stubGlobal('$fetch', (url: string, options: { method?: string; timeout?: number }) =>
      url.endsWith('/reviews') && options.timeout
        ? new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), options.timeout))
        : respond(url, options),
    );
    answer(session, 3);
    await settle(40_000);
    expect([session.offline.value, session.unsent.value]).toEqual([true, 1]);
    vi.stubGlobal('$fetch', respond);
    await settle(60_000);
    expect(kept()).toEqual([[key(0), 3]]);
  });
});

test('trying again with the button just as the connection returns skips no card', async () => {
  server.queue = due(3);
  server.fault = 'offline';
  const session = open();
  await session.start();
  expect(session.status.value).toBe('error');
  server.fault = null;
  server.delays['POST /session'] = 200;
  void session.start();
  window.dispatchEvent(new Event('online'));
  void session.start();
  await settle(1_000);
  expect(await answerAll(session, 1_000)).toEqual([key(0), key(1), key(2)]);
});

test('leaving the page ends its requests, once the answers have been tried', async () => {
  server.queue = due(13);
  const session = open();
  await session.start();
  server.fault = 'offline';
  server.delays['POST /session'] = 1_000;
  for (let n = 0; n < 12; n++) answer(session, 3);
  await settle(500);
  expect(session.status.value).toBe('waiting');
  session.stop();
  await settle(1_000);
  const requests = vi.fn(server.fetch);
  vi.stubGlobal('$fetch', requests);
  await settle(10 * 60_000);
  expect(requests).not.toHaveBeenCalled();
});

describe('when the login runs out', () => {
  test('answers wait until the reader signs in again', async () => {
    server.queue = due(3);
    const session = open();
    await session.start();
    server.fault = 401;
    answer(session, 3);
    await settle(1500);
    expect([session.signedOut.value, session.offline.value, session.unsent.value]).toEqual([true, false, 1]);

    server.fault = null;
    await session.resume();
    expect([session.signedOut.value, session.unsent.value]).toEqual([false, 0]);
    expect(server.saved).toHaveLength(1);
  });

  test('a session that could not start does so after signing in', async () => {
    server.queue = due(1);
    server.fault = 401;
    const session = open();
    await session.start();
    expect([session.status.value, session.signedOut.value]).toEqual(['error', true]);
    server.fault = null;
    await session.resume();
    expect([session.status.value, session.signedOut.value]).toEqual(['card', false]);
  });
});

describe('when someone else signs in', () => {
  test('here: nothing of the first reader reaches them, and it waits for its owner', async () => {
    server.queue = due(4);
    const session = open();
    await session.start();
    server.fault = 401;
    answer(session, 1);
    answer(session, 1);
    await settle(1500);
    server.fault = null;
    server.signedIn = 8;
    await session.resume();
    await settle(60_000);
    expect(session.otherReader.value).toBe(true);
    expect(server.accounts).toEqual({ 7: [], 8: [] });
    expect(session.unsent.value).toBe(2);
    session.stop();

    server.signedIn = 7;
    await open().start();
    expect(kept(server.accounts[7])).toEqual([
      [key(0), 1],
      [key(1), 1],
    ]);
    expect(server.accounts[8]).toEqual([]);
  });

  test('in another tab: the page hears it from the server, and takes none of their cards', async () => {
    server.queue = due(20);
    const session = open();
    await session.start();
    server.signedIn = 8;
    for (let n = 0; n < 9; n++) answer(session, 3);
    await settle(2000);
    expect(session.otherReader.value).toBe(true);
    expect(server.accounts).toEqual({ 7: [], 8: [] });
    expect(server.calls.filter((call) => call === 'POST /session')).toHaveLength(1);

    // They leave and the owner signs in again: the page goes on by itself.
    server.signedIn = 7;
    await settle(60_000);
    expect(session.otherReader.value).toBe(false);
    expect(server.accounts[7]).toHaveLength(9);
  });
});

describe('answers the server refuses', () => {
  test('only the wrong one is dropped', async () => {
    server.queue = due(4);
    server.refuses = (refused) => refused.key === key(1);
    const session = open();
    await session.start();
    for (let n = 0; n < 3; n++) answer(session, 3);
    await settle(1500);
    expect(server.saved.map((saved) => saved.key)).toEqual([key(0), key(2)]);
    expect(session.unsent.value).toBe(0);
  });

  test('none is dropped because the server does not know the address, as in the middle of an update', async () => {
    server.queue = due(2);
    const session = open();
    await session.start();
    server.faults['POST /reviews'] = 404;
    answer(session, 3);
    await settle(1500);
    expect(session.unsent.value).toBe(1);
    server.faults = {};
    await settle(5000);
    expect(kept()).toEqual([[key(0), 3]]);
  });
});

describe('undo', () => {
  test('an answer that has not left yet is never sent', async () => {
    server.queue = due(2);
    const session = open();
    await session.start();
    answer(session, 1);
    await session.undo();
    expect(session.current.value).toMatchObject({ key: key(0), schedule: { state: 'review' } });
    expect(session.revealed.value).toBe(false);
    answer(session, 3);
    await settle(1500);
    expect(server.saved.map((saved) => [saved.key, saved.rating])).toEqual([[key(0), 3]]);
    expect(session.progress.value.done).toBe(1);
  });

  test('an answer already sent is taken back on the server', async () => {
    server.queue = due(2);
    const session = open();
    await session.start();
    answer(session, 1);
    await settle(1500);
    expect(server.saved).toHaveLength(1);
    await session.undo();
    await settle(1500);
    expect(server.saved).toEqual([]);
    expect(session.current.value?.key).toBe(key(0));
  });

  test('an answer whose reply was lost is taken back too, and only the new one counts', async () => {
    server.queue = due(2);
    const session = open();
    await session.start();
    server.faults['POST /reviews'] = 'lost';
    answer(session, 1);
    await settle(1500);
    expect(kept()).toEqual([[key(0), 1]]);
    expect(session.unsent.value).toBe(1);
    await session.undo();
    answer(session, 3);
    server.faults = {};
    await settle(5000);
    expect(kept()).toEqual([[key(0), 3]]);
    expect(session.unsent.value).toBe(0);
  });

  test('an answer on its way is taken back once it arrives', async () => {
    server.queue = due(2);
    server.delays['POST /reviews'] = 800;
    const session = open();
    await session.start();
    answer(session, 1);
    await settle(1600);
    await session.undo();
    answer(session, 3);
    await settle(5000);
    expect(kept()).toEqual([[key(0), 3]]);
  });

  test('a word failed by mistake and then known does not come back in its minutes', async () => {
    server.queue = due(2);
    const session = open();
    await session.start();
    answer(session, 1);
    await session.undo();
    answer(session, 3);
    expect(await answerAll(session)).toEqual([key(1)]);
  });

  test('the last card can be taken back after the session ended', async () => {
    server.queue = due(1);
    const session = open();
    await session.start();
    answer(session, 1);
    answer(session, 3);
    await settle();
    expect(session.status.value).toBe('done');
    await session.undo();
    expect(session.status.value).toBe('card');
    expect(session.current.value?.schedule.state).toBe('relearning');
  });

  test.each([
    ['suspend', 'resume'],
    ['later', 'today'],
    ['known', 'unmark'],
  ] as const)('a card put away with "%s" comes back', async (action, opposite) => {
    server.queue = due(2);
    const session = open();
    await session.start();
    // Also before the answer shows.
    session.act(action);
    expect(session.current.value?.key).toBe(key(1));
    expect(session.lastAction.value).toEqual({ action, word: '食べる' });
    await settle(1500);
    await session.undo();
    expect(session.current.value?.key).toBe(key(0));
    await settle(1500);
    expect(server.bodies['POST /cards/actions']).toMatchObject([
      { action, keys: [key(0)], reader: 7, deck: 1 },
      { action: opposite, keys: [key(0)], reader: 7 },
    ]);
  });

  test('of a card that is still to be put away leaves nothing to send', async () => {
    server.queue = due(2);
    const session = open();
    await session.start();
    session.act('suspend');
    await session.undo();
    expect(await answerAll(session)).toEqual([key(0), key(1)]);
    expect(server.bodies['POST /cards/actions']).toBeUndefined();
  });

  test('a card started over is undone by the mark it left in its history', async () => {
    server.queue = due(2);
    const session = open();
    await session.start();
    session.act('restart');
    await settle(1500);
    await session.undo();
    await settle(1500);
    const [restarted] = server.bodies['POST /cards/actions'] as Array<{ undoneBy: string; at: number }>;
    expect(restarted?.at).toBe(NOON);
    expect(server.bodies['POST /undo']).toEqual([{ clientId: restarted?.undoneBy, reader: 7 }]);
  });

  test('a card started over by mistake comes back once, not again as a new word', async () => {
    server.queue = due(14);
    const session = open();
    await session.start();
    for (let n = 0; n < 7; n++) answer(session, 3);
    await settle(1500);
    const [restarted] = server.queue;
    session.act('restart');
    await settle(1500);
    // The server has it as a new word now, and deals it with the next ones.
    server.queue = [...server.queue.filter((card) => card !== restarted), studyCard(restarted?.key)];
    answer(session, 3);
    await settle(1500);
    await session.undo();
    await session.undo();
    expect(session.current.value?.key).toBe(restarted?.key);
    const seen = await answerAll(session);
    expect(seen.filter((one) => one === restarted?.key)).toHaveLength(1);
  });
});

describe('a card put away', () => {
  /** New words, `from:…` first. */
  const fresh = (from: number, count: number) => Array.from({ length: count }, (_, n) => studyCard(key(from + n)));
  /** Puts away one after another, and says which ones it saw and whether any was waited for. */
  async function putAway(session: Session, count: number, every: number) {
    const seen: string[] = [];
    let waits = 0;
    for (let n = 0; n < count; n++) {
      if (session.status.value !== 'card') waits += 1;
      seen.push(session.current.value?.key ?? '');
      session.act('known');
      await settle(every);
    }
    return { seen, waits };
  }
  const saidOf = () =>
    (server.bodies['POST /cards/actions'] ?? []).flatMap((body) => (body as { keys: string[] }).keys);

  test('goes to the server behind, in its order among the answers', async () => {
    server.queue = due(3);
    const session = open();
    await session.start();
    answer(session, 1);
    await settle(10);
    session.act('suspend');
    await settle(10);
    answer(session, 3);
    await settle(10);
    // The one that was failed, whose answer would bring it back if it came after this.
    expect(session.current.value?.key).toBe(key(0));
    session.act('later');
    await settle(100);
    expect(session.status.value).toBe('done');
    expect(server.calls.slice(1, 5)).toEqual([
      'POST /reviews',
      'POST /cards/actions',
      'POST /reviews',
      'POST /cards/actions',
    ]);
    expect(server.bodies['POST /cards/actions']).toMatchObject([
      { action: 'suspend', keys: [key(1)] },
      { action: 'later', keys: [key(0)], at: NOON + 30 },
    ]);
  });

  test('a new one leaves its place to another at once, though the server is far', async () => {
    server.queue = fresh(0, 1);
    server.spares = fresh(1, 40);
    const session = open();
    await session.start();
    server.delays = { 'POST /session': 300, 'POST /cards/actions': 300 };
    server.replies = server.delays;
    // One new word left for the day, and the reader knows twenty of them.
    const { seen, waits } = await putAway(session, 20, 250);
    expect([waits, new Set(seen).size]).toEqual([0, 20]);
    expect(session.progress.value).toEqual({ done: 0, total: 1 });
    answer(session, 3);
    await settle(10_000);
    expect(session.status.value).toBe('done');
    expect(saidOf()).toEqual(seen);
    expect(server.saved).toHaveLength(1);
  });

  test('the ones that take a place come after the others, and the day has as many', async () => {
    server.queue = fresh(0, 10);
    server.spares = fresh(10, 20);
    const session = open();
    await session.start();
    const share = useDayShare({
      isLoading: () => session.status.value === 'loading',
      isOver: () => session.status.value === 'done',
      progress: () => session.progress.value,
    });
    for (let n = 0; n < 4; n++) {
      session.act('known');
      expect(session.progress.value).toEqual({ done: 0, total: 10 });
    }
    for (let n = 1; n <= 10; n++) {
      expect(session.current.value?.key).toBe(key(3 + n));
      answer(session, 4);
      await settle(100);
      expect(session.progress.value).toEqual({ done: n, total: 10 });
      expect(share.value).toBeCloseTo(n / 10);
    }
    expect(session.status.value).toBe('done');
  });

  test('without one here for its place it waits for the server, with the card in sight', async () => {
    server.queue = fresh(0, 1);
    server.spares = fresh(1, 20);
    const session = open();
    await session.start();
    server.delays['POST /session'] = 1_000;
    const { waits } = await putAway(session, 9, 10);
    expect(waits).toBe(0);
    expect([session.status.value, session.current.value?.key]).toEqual(['waiting', key(8)]);
    // It is done: nothing more can be said of it.
    session.reveal();
    answer(session, 3);
    session.act('known');
    await settle(1_000);
    expect([session.status.value, session.current.value?.key]).toEqual(['card', key(9)]);
    expect(session.progress.value).toEqual({ done: 0, total: 1 });
    await settle(5_000);
    expect(saidOf()).toHaveLength(9);
  });

  test('with no more words the day has one less, and nobody waits to know it', async () => {
    server.queue = fresh(0, 3);
    const session = open();
    await session.start();
    session.act('known');
    expect(session.progress.value.total).toBe(2);
    await session.undo();
    expect(session.progress.value.total).toBe(3);
    session.act('known');
    session.act('known');
    session.act('known');
    await settle(100);
    expect(session.status.value).toBe('done');
    expect(server.calls.filter((call) => call === 'POST /session')).toHaveLength(1);
  });

  test('back on the table, it takes its place again', async () => {
    server.queue = fresh(0, 2);
    server.spares = fresh(2, 3);
    const session = open();
    await session.start();
    session.act('known');
    session.act('known');
    await session.undo();
    await session.undo();
    expect(session.progress.value.total).toBe(2);
    session.act('known');
    // The first of the ones in reserve is the first again.
    expect(await answerAll(session)).toEqual([key(1), key(2)]);
  });

  test('so it does when the other one was still on its way', async () => {
    server.queue = fresh(0, 2);
    server.spares = fresh(2, 20);
    const session = open();
    await session.start();
    await putAway(session, 4, 10);
    await settle(3_000);
    server.replies['POST /session'] = 1_000;
    await putAway(session, 9, 10);
    const undo = session.undo();
    await settle(2_000);
    await undo;
    expect(session.current.value?.key).toBe(key(12));
    expect(session.progress.value).toEqual({ done: 0, total: 2 });
    expect(await answerAll(session)).toHaveLength(2);
    expect(session.status.value).toBe('done');
  });

  test('is kept while there is no connection, like the answers', async () => {
    server.queue = fresh(0, 3);
    const session = open();
    await session.start();
    server.fault = 'offline';
    answer(session, 3);
    session.act('ignore');
    await settle(3_000);
    expect([session.offline.value, session.unsent.value, session.current.value?.key]).toEqual([true, 2, key(2)]);
    server.fault = null;
    window.dispatchEvent(new Event('online'));
    await settle(100);
    expect([session.offline.value, session.unsent.value]).toEqual([false, 0]);
    expect(saidOf()).toEqual([key(1)]);
  });
});

describe('going ahead with tomorrow', () => {
  test('brings its cards on the day it was asked on, and ends with none left', async () => {
    server.tomorrow = [studyCard(key(5), { schedule: reviewSchedule({ dueAt: NOON + DAY }) })];
    const session = open({ ahead: 20_522 });
    await session.start();
    expect(session.current.value?.key).toBe(key(5));
    answer(session, 3);
    await settle();
    expect(session.status.value).toBe('done');
    expect(session.summary.value?.ahead).toBe(0);
    expect(server.bodies['POST /session']).toMatchObject([{ ahead: 20_522 }]);
  });
});

describe('a word that does not stick', () => {
  const failing = (lapses: number) => studyCard(key(0), { schedule: reviewSchedule({ lapses }) });

  test.each([
    [4, false],
    [5, true],
    [6, false],
    [8, true],
  ])('failed after %i times, it comes back with help: %s', async (lapses, help) => {
    server.queue = [failing(lapses)];
    const session = open();
    await session.start();
    answer(session, 1);
    expect(session.current.value).toMatchObject({ slipping: help, schedule: { lapses: lapses + 1 } });
  });

  test.each([
    ['three times', 3, 2, true],
    ['three times, and three more', 3, 5, true],
    ['never', 0, 5, false],
  ])('the reader says when help comes: %s', async (_name, slipAt, lapses, help) => {
    server.options = { slipAt };
    server.queue = [failing(lapses)];
    const session = open();
    await session.start();
    answer(session, 1);
    expect(session.card.value?.slipping).toBe(help);
  });

  test.each([[[10]], [[]]])(
    'is paused then, for who wants that, and Undo brings it back (steps: %j)',
    async (steps) => {
      server.options = { slipPause: true };
      server.rules = { ...RULES, relearningSteps: steps };
      server.queue = [failing(5), ...due(3).slice(1)];
      const session = open();
      await session.start();
      answer(session, 1);
      expect(session.lastAction.value).toEqual({ action: 'suspend', word: '食べる' });
      expect(await answerAll(session)).toEqual([key(1), key(2)]);
      for (let n = 0; n < 3; n++) await session.undo();
      expect(session.current.value).toMatchObject({ key: key(0), schedule: { lapses: 5 } });
      // The server pauses it with the answer, and takes both back: nothing else is asked of it.
      expect(server.calls).not.toContain('POST /cards/actions');
    },
  );

  test('failed as often as the reader wants in a day, it waits for tomorrow, and Undo brings it back', async () => {
    server.rules = { ...RULES, failsToday: 3 };
    server.queue = [{ ...failing(0), failed: 1 }, ...due(2).slice(1)];
    const session = open();
    await session.start();
    answer(session, 1);
    expect(session.lastAction.value).toBeNull();
    answer(session, 3);
    expect(session.current.value).toMatchObject({ key: key(0), failed: 2 });
    session.reveal();
    expect(session.previews.value?.[1].dueAt).toBeGreaterThan(NOON + DAY / 2);
    session.answer(1);
    expect(session.lastAction.value).toEqual({ action: 'later', word: '食べる' });
    await session.undo();
    expect(session.current.value).toMatchObject({ key: key(0), failed: 2 });
    answer(session, 1);
    await settle();
    expect(session.status.value).toBe('done');
    expect(server.calls).not.toContain('POST /cards/actions');
  });

  test('has help until it is known or the reader wants none, also when it fails again meanwhile', async () => {
    server.queue = [failing(5)];
    const session = open();
    await session.start();
    answer(session, 1);
    answer(session, 1);
    expect(session.card.value?.slipping).toBe(true);
    session.dismissHelp();
    expect(session.card.value?.slipping).toBe(false);
    answer(session, 1);
    expect(session.current.value).toMatchObject({ slipping: false, schedule: { lapses: 6 } });
  });

  test('keeps the scene the reader picks', async () => {
    server.queue = due(2);
    const session = open();
    await session.start();
    session.reveal();
    await session.keepScene(scene('scene-9'));
    expect(session.current.value).toMatchObject({ pinned: true, scene: { segment: { publicId: 'scene-9' } } });
    expect(server.bodies['PATCH /cards']).toEqual([
      { key: key(0), segment: 'scene-9', pinned: true, reader: 7, deck: 1 },
    ]);
    session.answer(3);
    await settle(1500);
    expect(server.saved).toMatchObject([{ key: key(0), segment: 'scene-9' }]);
  });
});

describe('coming back after a while', () => {
  /** The first `count` cards, answered on another device. */
  const elsewhere = (count: number) => {
    server.queue = server.queue.slice(count);
  };

  test('what was answered on another device is not asked again', async () => {
    server.queue = due(8);
    const session = open();
    await session.start();
    hide();
    await settle(3 * 3_600_000);
    elsewhere(6);
    comeBack();
    await settle(100);
    expect(await answerAll(session)).toEqual([key(6), key(7)]);
    expect(session.progress.value).toEqual({ done: 2, total: 2 });
  });

  test('a card with its answer showing is answered first, and the rest is dealt again', async () => {
    server.queue = due(8);
    const session = open();
    await session.start();
    session.reveal();
    elsewhere(6);
    await away(30);
    expect([session.status.value, session.current.value?.key]).toEqual(['card', key(0)]);
    session.answer(3);
    await settle(100);
    expect(await answerAll(session)).toEqual([key(6), key(7)]);
  });

  test('nor what it had while it waited for more cards', async () => {
    server.queue = due(13);
    const session = open();
    await session.start();
    server.fault = 'offline';
    for (let n = 0; n < 12; n++) answer(session, 1);
    await settle(100);
    expect(session.status.value).toBe('waiting');
    hide();
    // A phone stops the page, timers and all.
    vi.setSystemTime(Date.now() + 3 * 3_600_000);
    server.fault = null;
    comeBack();
    await settle(6_000);
    // The twelve it failed were answered again elsewhere.
    expect(await answerAll(session)).toEqual([key(12)]);
  });

  test('without a connection it goes on with what it had', async () => {
    server.queue = due(3);
    const session = open();
    await session.start();
    server.fault = 'offline';
    await away(30);
    expect(await answerAll(session)).toEqual([key(0), key(1), key(2)]);
    server.fault = null;
    window.dispatchEvent(new Event('online'));
    await settle(100);
    expect(kept()).toHaveLength(3);
  });

  test('a server that does not reply does not leave it without cards', async () => {
    server.queue = due(3);
    const session = open();
    await session.start();
    server.delays['POST /session'] = 600_000;
    await away(30);
    expect(session.status.value).toBe('waiting');
    await settle(6_000);
    expect([session.status.value, session.current.value?.key]).toEqual(['card', key(0)]);
  });

  test('a reply that comes too late is dropped, as the reader has gone on without it', async () => {
    server.queue = due(3);
    const session = open();
    await session.start();
    server.replies['POST /session'] = 9_000;
    await away(30);
    await settle(6_000);
    answer(session, 3);
    await settle(10_000);
    expect(await answerAll(session)).toEqual([key(1), key(2)]);
  });

  test('a word failed just before is still to come, though the server did not get to know', async () => {
    server.queue = due(3);
    const session = open();
    await session.start();
    server.faults['POST /reviews'] = 503;
    answer(session, 1);
    await away(30);
    expect(await answerAll(session)).toEqual([key(0), key(1), key(2)]);
  });

  test('a look at another tab changes nothing', async () => {
    server.queue = due(3);
    const session = open();
    await session.start();
    await away(1);
    expect(session.current.value?.key).toBe(key(0));
    expect(server.calls.filter((call) => call === 'POST /session')).toHaveLength(1);
  });
});

describe('two tabs of one reader', () => {
  test('each answer counts once, whichever sends it', async () => {
    server.queue = due(4);
    const [first, second] = [open(), open()];
    await first.start();
    server.queue = due(4).slice(2);
    await second.start();
    server.queue = due(4);
    server.fault = 'offline';
    answer(first, 3);
    answer(second, 1);
    answer(first, 3);
    await settle(5_000);
    server.fault = null;
    await settle(60_000);
    expect(kept()).toEqual([
      [key(0), 3],
      [key(2), 1],
      [key(1), 3],
    ]);
    expect([first.unsent.value, second.unsent.value]).toEqual([0, 0]);
  });

  test('an answer the other tab may have sent is taken back on the server', async () => {
    server.queue = due(2);
    const first = open();
    await first.start();
    answer(first, 1);
    server.faults['POST /reviews'] = 'lost';
    await open().start();
    server.faults = {};
    await first.undo();
    answer(first, 3);
    await settle(5_000);
    expect(kept()).toEqual([[key(0), 3]]);
  });
});

describe('the card’s scene', () => {
  test('each change shows one not seen on this card, and asks only when it has none left', async () => {
    server.queue = due(1);
    const session = open();
    await session.start();
    expect(await session.changeScene()).toBe(true);
    expect(session.card.value?.scene?.segment.publicId).toBe('scene-2');
    expect(await session.changeScene()).toBe(true);
    expect(session.card.value?.scene?.segment.publicId).toBe('scene-3');
    server.scenes = [];
    expect(await session.changeScene()).toBe(false);
    expect(server.bodies['POST /scenes']).toMatchObject([
      { exclude: ['scene-1'] },
      { exclude: ['scene-1', 'scene-2', 'scene-3'] },
    ]);
  });

  test('a scene of ours takes the place of the one the card brought', async () => {
    server.queue = [cardOfTheirs({ schedule: reviewSchedule({ dueAt: NOON - 1_000 }) })];
    server.scenes = [scene('scene-2')];
    const session = open();
    await session.start();
    expect(await session.changeScene()).toBe(true);
    expect(server.bodies['POST /scenes']).toMatchObject([{ exclude: [] }]);
    expect(session.current.value).toMatchObject({ own: null, scene: { segment: { publicId: 'scene-2' } } });

    await session.keepScene(scene('scene-3'));
    await session.edit({ pinned: false, own: false });
    expect(server.bodies['PATCH /cards']).toMatchObject([
      { segment: 'scene-3', pinned: true },
      { pinned: false, own: false },
    ]);
    expect(session.current.value).toMatchObject({ own: null, pinned: false });
  });

  test('scenes that arrive after the card is gone are not the next one’s', async () => {
    server.queue = due(2);
    server.delays['POST /scenes'] = 700;
    const session = open();
    await session.start();
    const late = session.changeScene();
    answer(session, 3);
    await settle(700);
    expect(await late).toBeNull();
    server.scenes = [scene('scene-of-the-second')];
    const own = session.changeScene();
    await settle(700);
    expect(await own).toBe(true);
    expect(session.card.value?.scene?.segment.publicId).toBe('scene-of-the-second');
  });

  test('pinning a card pins the scene on screen', async () => {
    server.queue = due(1);
    const session = open();
    await session.start();
    await session.changeScene();
    await session.edit({ pinned: true, note: 'mine' });
    expect(server.bodies['PATCH /cards']).toEqual([
      { key: key(0), pinned: true, note: 'mine', segment: 'scene-2', reader: 7, deck: 1 },
    ]);
    expect(session.current.value).toMatchObject({ pinned: true, note: 'mine' });
  });

  test('merges new stroke parts returned with replacement writing scenes without duplicates', async () => {
    const part = (character: string, strokes: string[]) => ({
      character,
      skill: 'writing' as const,
      meanings: [],
      readings: [],
      strokes,
      numbers: [],
      level: null,
      strokeCount: strokes.length,
    });
    server.queue = [
      studyCard('1358280:たべる:writing', {
        schedule: reviewSchedule({ dueAt: NOON - DAY }),
        kanji: {
          character: '食べる',
          skill: 'writing',
          meanings: ['to eat'],
          readings: ['たべる'],
          strokes: [],
          numbers: [],
          level: '9級',
          strokeCount: 13,
          parts: [part('食', ['M1,1']), part('べ', ['M2,2'])],
        },
      }),
    ];
    server.sceneParts = [part('べ', ['M2,2']), part('た', ['M3,3'])];
    const session = open();
    await session.start();
    expect(await session.changeScene()).toBe(true);
    expect(session.card.value?.kanji?.parts?.map((p) => p.character)).toEqual(['食', 'べ', 'た']);
  });
});

describe('cards that came in a file from Anki', () => {
  const asked = () => server.calls.filter((call) => call.startsWith('GET /note-types'));
  beforeEach(() => void Object.assign(site, { cardOrigin: 'https://cards.test' }));
  afterEach(() => void delete site.cardOrigin);

  test('come drawn as they were there, and the templates of all of them are asked for once', async () => {
    const [first, second] = due(3) as [StudyCard, StudyCard, StudyCard];
    server.queue = [
      { ...first, look: ankiLook() },
      { ...second, look: ankiLook({ fields: ['犬', 'dog', '[sound:犬.mp3]'] }, { ord: 1, pass: 'look.2' }) },
      ...due(3).slice(2),
    ];
    const session = open();
    await session.start();
    expect(session.card.value?.drawn).toEqual({
      front: '<b>食べる</b>',
      back: '<b>食べる</b><hr id=answer>to eat',
      bodyClass: 'card card1',
      sounds: { front: [], back: [] },
      styles: '<style>.card { color: teal }</style>',
      folder: 'https://cards.test/d/look.1/',
    });
    const [next, last] = session.nextCards(5) as StudyCard[];
    expect(next?.drawn).toMatchObject({ front: 'dog', back: '犬', folder: 'https://cards.test/d/look.2/' });
    // One without a look of its own goes in our design.
    expect(last?.drawn).toBeUndefined();
    expect(asked()).toEqual(['GET /note-types/1']);
  });

  test('look the same when they come back in the same session', async () => {
    server.queue = due(1).map((card) => ({ ...card, look: ankiLook() }));
    const session = open();
    await session.start();
    const { drawn } = session.card.value ?? {};
    answer(session, 1);
    await settle(1_000);
    expect(session.card.value).toMatchObject({ failed: 1 });
    expect(session.card.value?.drawn).toBe(drawn);
  });

  test.each([
    ['is gone', () => delete server.noteTypes[1]],
    ['is badly made', () => Object.assign(server.noteTypes, { 1: { name: 'Mining', data: 'zAAAA' } })],
  ])('go in our design when what draws them %s', async (_, spoil) => {
    spoil();
    server.queue = due(2).map((card) => ({ ...card, look: ankiLook() }));
    const session = open();
    await session.start();
    expect([session.status.value, session.card.value?.drawn]).toEqual(['card', undefined]);
    expect(asked()).toHaveLength(1);
  });

  test('go in our design where nothing opens their files', async () => {
    delete site.cardOrigin;
    server.queue = due(1).map((card) => ({ ...card, look: ankiLook() }));
    const session = open();
    await session.start();
    expect([session.status.value, session.card.value?.drawn, asked()]).toEqual(['card', undefined, []]);
  });

  test('wait for what draws them as for any other answer of the server', async () => {
    server.queue = due(1).map((card) => ({ ...card, look: ankiLook() }));
    server.faults['GET /note-types/1'] = 'offline';
    const session = open();
    await session.start();
    expect(session.status.value).toBe('error');
    server.faults = {};
    await session.start();
    expect(session.card.value?.drawn).toBeDefined();
  });
});

describe('with the cards of the next days on this device', () => {
  /** What this device keeps for reader 7: these reviews, all of today. */
  const keep = (cards: StudyCard[]) => {
    keepOfflineFor({ userId: '7', preferences: {} });
    return savePlan({
      reader: 7,
      locale: 'en',
      clock: 0,
      cards: cards.map((card) => ({ ...card, day: 20_522 })),
      days: [0, 1, 2].map((n) => ({ day: 20_522 + n, rooms: {}, fresh: { 1: 5 } })),
      decks: [],
      load: [],
      settings: settings(),
      rules: RULES,
      today: 20_522,
      now: NOON,
    });
  };
  const connection = (on: boolean) => {
    server.fault = on ? null : 'offline';
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(on);
    if (on) window.dispatchEvent(new Event('online'));
  };

  test('a session that loses the connection goes on to the last card, and ends', async () => {
    server.queue = due(20);
    await keep(server.queue);
    const session = open();
    await session.start();
    expect(session.progress.value.total).toBe(20);
    expect(session.current.value).toMatchObject({ key: key(0), note: 'its picture is from here' });
    expect(session.card.value?.kept).toBeUndefined();
    connection(false);

    const seen = await answerAll(session);
    await settle(3000);

    expect(seen).toEqual(server.queue.map((card) => card.key));
    expect(session).toMatchObject({ status: { value: 'done' }, offline: { value: true }, unsent: { value: 20 } });
    connection(true);
    await settle(100);
    expect(server.saved).toHaveLength(20);
    expect([session.offline.value, session.unsent.value]).toEqual([false, 0]);
  });

  test('one that starts without it uses them, and takes the ones of the server when it is back', async () => {
    server.queue = due(8);
    await keep(server.queue.slice(0, 6));
    connection(false);
    const session = open();
    await session.start();
    expect(session.current.value).toMatchObject({ key: key(0), kept: true, note: 'its picture is from here' });
    answer(session, 1);
    await settle(100);

    connection(true);
    await settle(100);
    expect(kept()).toEqual([[key(0), 1]]);
    // The one on the table stays, and the one after it comes from the server.
    expect(session.current.value).toMatchObject({ key: key(1), kept: true });
    answer(session, 3);
    await settle(100);
    expect(session.card.value?.kept).toBeUndefined();
    expect(await answerAll(session)).toHaveLength(6);
  });

  test('one whose first cards were asked for and do not come uses them too', async () => {
    server.queue = due(2);
    await keep(server.queue);
    const session = open({ first: { words: () => new Promise(() => {}) } });
    void session.start();
    await settle(4_900);
    expect(session.status.value).toBe('loading');
    await settle(100);
    expect(session.current.value).toMatchObject({ key: key(0), kept: true });
  });

  test('a design of the community gets the pictures from where it can reach them', async () => {
    server.queue = due(1);
    await keep(server.queue);
    server.options = { template: 'kiku' };
    const session = open();
    await session.start();
    expect(session.card.value?.note).toBeNull();
  });

  test('newer cards that arrive during a session do not bring back what it has answered', async () => {
    server.queue = due(20);
    await keep(server.queue);
    const session = open();
    await session.start();
    answer(session, 3);
    answer(session, 3);
    await settle(1500);
    // As the start page does, which was still bringing them.
    const outbox = new StudyOutbox(7);
    const known = outbox.given();
    expect(known).toHaveLength(2);
    await keep(server.queue);
    outbox.settle(known.map((one) => one.clientId));
    connection(false);

    const seen = await answerAll(session);

    expect(new Set(seen).size).toBe(18);
    expect(seen).not.toContain(key(0));
  });

  test('a page opened again without it knows what was answered on the last one', async () => {
    server.queue = due(3);
    await keep(server.queue);
    connection(false);
    const first = open();
    await first.start();
    answer(first, 1);
    answer(first, 3);
    first.stop();
    await settle(11 * 60_000);

    const second = open();
    await second.start();

    // The failed one is back, ahead of the one that was left.
    expect(await answerAll(second)).toEqual([key(0), key(2)]);
  });

  test('a slow server does not keep the reader waiting, nor does a login that ran out', async () => {
    server.queue = due(3);
    await keep(server.queue);
    server.delays['POST /session'] = 60_000;
    vi.stubGlobal('$fetch', (url: string, options: { timeout?: number }) =>
      Promise.race([
        server.fetch(url, options),
        new Promise((_, no) => setTimeout(() => no(new Error('timed out')), options.timeout)),
      ]),
    );
    const slow = open();
    void slow.start();
    await settle(5100);
    expect([slow.status.value, slow.card.value?.kept]).toEqual(['card', true]);
    // Not even that long when the page itself came from this device, because the server did not give it.
    document.documentElement.toggleAttribute('data-kept', true);
    const again = open();
    void again.start();
    await settle(1100);
    expect([again.status.value, again.card.value?.kept]).toEqual(['card', true]);
    document.documentElement.removeAttribute('data-kept');

    server.delays = {};
    server.fault = 401;
    const out = open();
    await out.start();
    expect([out.status.value, out.card.value?.kept, out.signedOut.value]).toEqual(['card', true, true]);
  });

  test('nobody else gets them', async () => {
    await keep(due(3));
    connection(false);
    const other = open({ reader: 8 });
    await other.start();
    expect([other.status.value, other.current.value]).toEqual(['error', null]);

    connection(true);
    server.signedIn = 8;
    const mine = open({ reader: 7 });
    await mine.start();
    expect([mine.status.value, mine.otherReader.value]).toEqual(['error', true]);
  });
});
