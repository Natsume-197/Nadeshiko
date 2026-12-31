import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { NOON, schedule, studyCard } from '../../test/study-fixtures';
import type { StudyAct, StudyAnswer } from './study';
import { deliver, deliverInTurn, Outbox, pickNext, sendWhatWaits, spread, StudyOutbox } from './studyQueue';

vi.mock('~/utils/reportError', () => ({ reportError: vi.fn() }));

const MINUTE = 60_000;
const learning = (key: string, dueAt: number) => studyCard(key, { schedule: schedule({ state: 'learning', dueAt }) });

describe('pickNext', () => {
  const ready = [studyCard('a'), studyCard('b')];

  test('a word whose minutes are up comes before the rest', () => {
    const waiting = [learning('late', NOON + MINUTE), learning('soon', NOON - MINUTE)];
    expect(pickNext(ready, waiting, NOON, false)?.key).toBe('soon');
    expect(pickNext(ready, [learning('late', NOON + MINUTE)], NOON, false)?.key).toBe('a');
  });

  test('with nothing else left, a word comes a little before its time, but not much', () => {
    expect(pickNext([], [learning('x', NOON + 10 * MINUTE)], NOON, false)?.key).toBe('x');
    expect(pickNext([], [learning('x', NOON + 45 * MINUTE)], NOON, false)).toBeNull();
  });

  test('how much before is up to the reader', () => {
    const waiting = [learning('x', NOON + 10 * MINUTE)];
    expect(pickNext([], waiting, NOON, false, 5 * MINUTE)).toBeNull();
    expect(pickNext([], waiting, NOON, false, 0)).toBeNull();
    expect(pickNext([], [learning('x', NOON + 90 * MINUTE)], NOON, false, 120 * MINUTE)?.key).toBe('x');
  });

  test('while more cards are on their way, it waits for them', () => {
    expect(pickNext([], [learning('x', NOON + 10 * MINUTE)], NOON, true)).toBeNull();
  });
});

describe('spread', () => {
  const place = (cards: string, dealt = 0, upcoming = 0) => ({ hand: [...cards], dealt, upcoming });

  test('the cards of one place are as they were', () => {
    expect(spread([place('abc'), place('')])).toEqual(['a', 'b', 'c']);
  });

  test('a few go among many, from the first to the last', () => {
    expect(spread([place('AB'), place('abcdefgh')]).join('')).toBe('abAcdefBgh');
    expect(spread([place('A'), place('abcd')]).join('')).toBe('abAcd');
  });

  test('what has come already and what is still to come count too', () => {
    // Half of theirs are done, and three quarters of ours.
    expect(spread([place('A', 3), place('abc', 6, 3)]).join('')).toBe('abcA');
    expect(spread([place('AB', 0, 8), place('ab')]).join('')).toBe('ABab');
  });
});

/** Answers in the order they are made, a second apart. */
let clock = NOON;
beforeEach(() => {
  clock = NOON;
});
const answer = (clientId: string, key = `card-${clientId}`): StudyAnswer => {
  clock += 1000;
  return { clientId, key, rating: 3, reviewedAt: clock, durationMs: 1000, segment: null };
};

/** The browser's storage, which outlives its pages. `full` refuses to store anything else. */
class Device implements Storage {
  [name: string]: unknown;
  private readonly values = new Map<string, string>();
  constructor(readonly full = false) {}
  get length() {
    return this.values.size;
  }
  key = (index: number) => [...this.values.keys()][index] ?? null;
  getItem = (key: string) => this.values.get(key) ?? null;
  removeItem = (key: string) => void this.values.delete(key);
  clear = () => this.values.clear();
  setItem = (key: string, value: string) => {
    if (this.full) throw new Error('QuotaExceededError');
    this.values.set(key, value);
  };
  /** What a tab in another process sees for a moment: it reads the storage as it was, and writes on it as it is. */
  asItWas(): Storage {
    const then = new Device();
    for (const [key, value] of this.values) then.setItem(key, value);
    then.setItem = this.setItem;
    then.removeItem = this.removeItem;
    return then;
  }
}
const ids = (batch: Array<{ clientId: string }> | string | null) =>
  Array.isArray(batch) ? batch.map((review) => review.clientId) : batch;

describe('StudyOutbox', () => {
  test('answers outlive the page: another one reads them back in order', () => {
    const device = new Device();
    const page = new StudyOutbox(7, device);
    const [first, second] = [answer('b'), answer('a')];
    page.add(second);
    page.add(first);
    const next = new StudyOutbox(7, device);
    expect(next.next(10)).toEqual([first, second]);
    expect(next.keys()).toEqual(['card-b', 'card-a']);
  });

  test('sends at most what it is told, and forgets only what was sent', () => {
    const box = new StudyOutbox(7, new Device());
    for (const id of ['1', '2', '3']) box.add(answer(id));
    const batch = box.next(2) as StudyAnswer[];
    expect(ids(batch)).toEqual(['1', '2']);
    box.add(answer('4'));
    box.sent(batch);
    expect(box.keys()).toEqual(['card-3', 'card-4']);
  });

  test('an answer taken back before it left is never sent', () => {
    const box = new StudyOutbox(7, new Device());
    box.add(answer('1'));
    box.undo('1');
    expect([box.next(10), box.size]).toEqual([null, 0]);
  });

  test('taken back once it may have left, it goes again and the undo after it, before what came later', () => {
    const device = new Device();
    const box = new StudyOutbox(7, device);
    box.add(answer('1'));
    box.next(10);
    box.undo('1');
    box.add(answer('2'));
    expect(box.size).toBe(2);

    // It may also be another page that sends them.
    const later = new StudyOutbox(7, device);
    const sent: unknown[] = [];
    for (let next = later.next(10); next; next = later.next(10)) {
      sent.push(ids(next));
      later.sent(next);
    }
    expect(sent).toEqual([['1'], '1', ['2']]);
    expect(box.size).toBe(0);
  });

  test('taken back after it was saved, only the undo goes', () => {
    const box = new StudyOutbox(7, new Device());
    box.add(answer('1'));
    box.sent(box.next(10) as StudyAnswer[]);
    box.undo('1');
    expect([box.size, box.next(10)]).toEqual([1, '1']);
    box.sent('1');
    expect(box.next(10)).toBeNull();
  });

  test('two tabs that write at the same moment lose nothing of each other', () => {
    const device = new Device();
    const [here, there] = [new StudyOutbox(7, device), new StudyOutbox(7, device)];
    here.add(answer('1'));
    const batch = here.next(10) as StudyAnswer[];
    const slow = new StudyOutbox(7, device.asItWas());
    there.add(answer('2'));
    slow.sent(batch);
    slow.add(answer('3'));
    expect(ids(new StudyOutbox(7, device).next(10))).toEqual(['2', '3']);
  });

  test('each reader of a device has their own', () => {
    const device = new Device();
    new StudyOutbox(7, device).add(answer('1'));
    new StudyOutbox(78, device).add(answer('2'));
    expect(new StudyOutbox(7, device).keys()).toEqual(['card-1']);
    expect(new StudyOutbox(8, device).next(10)).toBeNull();
  });

  test('where nothing can be stored, it still remembers until the page closes', () => {
    for (const storage of [new Device(true), null]) {
      const box = new StudyOutbox(7, storage);
      box.add(answer('1'));
      box.add(answer('2'));
      const batch = box.next(1) as StudyAnswer[];
      expect(ids(batch)).toEqual(['1']);
      box.undo('1');
      box.sent(batch);
      expect(box.next(10)).toBe('1');
      box.sent('1');
      expect(ids(box.next(10))).toEqual(['2']);
    }
  });

  test('an entry that cannot be read holds nothing else back', () => {
    const device = new Device();
    device.setItem('nd-study-outbox:7:1', '{"oops');
    device.setItem('nd-study-outbox:7:2', 'null');
    const box = new StudyOutbox(7, device);
    expect([box.size, box.next(10)]).toEqual([0, null]);
    box.add(answer('3'));
    expect(ids(box.next(10))).toEqual(['3']);
  });
});

/** The server: what each account has, by the id of the answer. An answer taken back is known, and does not count. */
class Server {
  accounts: Record<number, Map<string, 'saved' | 'undone'>> = { 7: new Map(), 8: new Map() };
  signedIn: number | null = 7;

  /** The status it answers with. */
  receive(path: string, body: { reader: number; reviews?: StudyAnswer[]; clientId?: string }, cookie: number | null) {
    const account = this.accounts[cookie ?? 0];
    if (!account) return 401;
    if (body.reader !== cookie) return 403;
    if (path.endsWith('/undo')) {
      if (account.has(body.clientId ?? '')) account.set(body.clientId ?? '', 'undone');
    } else {
      for (const { clientId } of body.reviews ?? []) if (!account.has(clientId)) account.set(clientId, 'saved');
    }
    return 200;
  }
  has = (reader: number) =>
    [...(this.accounts[reader] ?? [])].flatMap(([clientId, state]) => (state === 'saved' ? [clientId] : [])).sort();
}
const refusal = (status: number) => Object.assign(new Error(String(status)), { status });

describe('on a device that keeps the cards of the next days', () => {
  const given = (box: StudyOutbox) => ids(box.given());
  const send = (box: StudyOutbox) => {
    for (let next = box.next(10); next; next = box.next(10)) box.sent(next);
  };

  test('the answers sent stay until newer cards know of them, and are not sent again', () => {
    const box = new StudyOutbox(7, new Device(), () => true);
    for (const id of ['1', '2']) box.add(answer(id));
    send(box);
    box.add(answer('3'));
    expect([box.size, box.keys(), given(box)]).toEqual([1, ['card-3'], ['1', '2', '3']]);

    // Newer cards were asked for when the first two had been sent, and the third had not.
    box.settle(['1', '2', '3']);
    expect([box.size, given(box)]).toEqual([1, ['3']]);
  });

  test('one taken back is not among them, before and after the server knows', () => {
    const box = new StudyOutbox(7, new Device(), () => true);
    for (const id of ['1', '2']) box.add(answer(id));
    send(box);
    box.undo('1');
    expect([box.next(10), given(box)]).toEqual(['1', ['2']]);
    send(box);
    expect([box.next(10), box.size, given(box)]).toEqual([null, 0, ['2']]);
  });

  test('any other device forgets them once they are sent', () => {
    const box = new StudyOutbox(7, new Device());
    box.add(answer('1'));
    send(box);
    expect(given(box)).toEqual([]);
  });
});

describe('what is done to a card in place of answering it', () => {
  const act = (id: string, action: StudyAct['action'], more: Partial<StudyAct> = {}): StudyAct => {
    clock += 1_000;
    return { clientId: `act-${id}`, key: `card-${id}`, reviewedAt: clock, action, deck: 1, source: null, ...more };
  };
  /** Each request, by its cards. */
  let sent: Array<[path: string, cards: string[], what?: Record<string, unknown>]>;
  let faults: number[];
  beforeEach(() => {
    sent = [];
    faults = [];
    type Body = { reviews?: StudyAnswer[]; keys?: string[]; clientId?: string } & Record<string, unknown>;
    vi.stubGlobal('$fetch', async (path: string, { body }: { body: Body }) => {
      const { reviews, keys, clientId, reader: _reader, ...what } = body;
      const cards = reviews?.map(({ key }) => key) ?? keys ?? [clientId ?? ''];
      const given = Object.entries(what).filter(([, value]) => value !== undefined);
      const call = path.split('/').at(-1) ?? '';
      sent.push(given.length > 0 ? [call, cards, Object.fromEntries(given)] : [call, cards]);
      const fault = faults.shift();
      if (fault) throw refusal(fault);
      return { results: [] };
    });
  });

  test('goes in its order among the answers, and the same done to several cards goes together', async () => {
    const box = new StudyOutbox(7, new Device());
    box.add(answer('1'));
    box.add(answer('2'));
    for (const id of ['3', '4']) box.add(act(id, 'known'));
    box.add(act('5', 'known', { deck: 2 }));
    box.add(answer('6'));
    // Each of these is of the day it was done on.
    for (const id of ['7', '8']) box.add(act(id, 'later'));
    await deliver(box);
    expect(sent).toEqual([
      ['reviews', ['card-1', 'card-2']],
      ['actions', ['card-3', 'card-4'], { action: 'known', deck: 1 }],
      ['actions', ['card-5'], { action: 'known', deck: 2 }],
      ['reviews', ['card-6']],
      ['actions', ['card-7'], { action: 'later', deck: 1, at: NOON + 7_000, undoneBy: 'act-7' }],
      ['actions', ['card-8'], { action: 'later', deck: 1, at: NOON + 8_000, undoneBy: 'act-8' }],
    ]);
    expect(box.size).toBe(0);
  });

  test('is about the card as its answers leave it, though the clock was put back', async () => {
    const box = new StudyOutbox(7, new Device());
    box.add(answer('1'));
    box.add(act('1', 'suspend', { reviewedAt: NOON - MINUTE }));
    await deliver(box);
    expect(sent.map(([path]) => path)).toEqual(['reviews', 'actions']);
  });

  test('taken back before it left is forgotten, and after that is undone by its opposite', async () => {
    const box = new StudyOutbox(7, new Device());
    box.add(act('1', 'known'));
    box.undo('act-1');
    expect(box.size).toBe(0);

    box.add(act('2', 'known'));
    await deliver(box);
    box.undo('act-2');
    await deliver(box);
    expect(sent).toEqual([
      ['actions', ['card-2'], { action: 'known', deck: 1 }],
      ['actions', ['card-2'], { action: 'unmark' }],
    ]);
  });

  test('a card started over is brought back by the id that it went with', async () => {
    const box = new StudyOutbox(7, new Device());
    box.add(act('1', 'restart'));
    await deliver(box);
    box.undo('act-1');
    await deliver(box);
    expect(sent).toEqual([
      ['actions', ['card-1'], { action: 'restart', deck: 1, at: NOON + 1_000, undoneBy: 'act-1' }],
      ['undo', ['act-1']],
    ]);
  });

  test('waits here like the answers, also when the page has closed', async () => {
    const device = new Device();
    faults = [503];
    const box = new StudyOutbox(7, device);
    box.add(act('1', 'ignore'));
    await expect(deliver(box)).rejects.toThrow();
    await deliver(new StudyOutbox(7, device));
    expect(sent.map(([, cards]) => cards)).toEqual([['card-1'], ['card-1']]);
    expect(box.size).toBe(0);
  });

  test('one that the server refuses does not hold back the others', async () => {
    faults = [400, 400];
    const box = new StudyOutbox(7, new Device());
    for (const id of ['1', '2']) box.add(act(id, 'known'));
    await deliver(box);
    expect(sent.map(([, cards]) => cards)).toEqual([['card-1', 'card-2'], ['card-1'], ['card-2']]);
    expect(box.size).toBe(0);
  });

  test('leaves the place that a card has in the day, until it is taken back', () => {
    const box = new StudyOutbox(7, new Device());
    box.add(answer('1'));
    for (const id of ['2', '3']) box.add(act(id, 'known'));
    expect([box.keys(), box.away()]).toEqual([['card-1'], ['card-2', 'card-3']]);
    box.undo('act-2');
    expect([box.keys(), box.away()]).toEqual([['card-1'], ['card-3']]);

    // The server may have this one already, so what undoes it goes after it.
    box.sent(box.next(10) as StudyAnswer[]);
    expect(ids(box.next(10))).toEqual(['act-3']);
    box.undo('act-3');
    expect([box.away(), box.size]).toEqual([[], 2]);
  });
});

describe('deliver', () => {
  afterEach(() => vi.useRealTimers());
  let server: Server;
  let requests: string[][];
  /** The status of each request to come; `null` for one that never arrives. After these, all goes well. */
  let faults: Array<number | null>;
  let wrong: string[];
  beforeEach(() => {
    server = new Server();
    requests = [];
    faults = [];
    wrong = [];
    vi.stubGlobal('$fetch', async (path: string, { body }: { body: Parameters<Server['receive']>[1] }) => {
      requests.push(body.reviews?.map((review) => review.clientId) ?? ['undo', body.clientId ?? '']);
      const fault = faults.shift();
      if (fault === null) throw new TypeError('fetch failed');
      if (fault) throw refusal(fault);
      if (body.reviews?.some((review) => wrong.includes(review.clientId))) throw refusal(400);
      const status = server.receive(path, body, server.signedIn);
      if (status !== 200) throw refusal(status);
      return { results: [], undone: null };
    });
  });
  const boxWith = (...clientIds: string[]) => {
    const box = new StudyOutbox(7, new Device());
    for (const id of clientIds) box.add(answer(id));
    return box;
  };

  test('sends all there is, a hundred at a time', async () => {
    const box = boxWith(...Array.from({ length: 230 }, (_, n) => String(n)));
    await deliver(box);
    expect(requests.map((batch) => batch.length)).toEqual([100, 100, 30]);
    expect([server.has(7).length, box.size]).toEqual([230, 0]);
  });

  test('drops only the answer that is wrong', async () => {
    wrong = ['2'];
    const box = boxWith('1', '2', '3');
    await deliver(box);
    expect([server.has(7), box.size]).toEqual([['1', '3'], 0]);
  });

  test.each([null, 401, 403, 404, 429, 500, 503])('keeps everything when the server misses it (%s)', async (fault) => {
    faults = [fault];
    const box = boxWith('1', '2');
    await expect(deliver(box)).rejects.toThrow();
    expect(box.keys()).toEqual(['card-1', 'card-2']);
    await deliver(box);
    expect(server.has(7)).toEqual(['1', '2']);
  });

  test('what a session that was just left is sending is not sent again, and is all there before anybody goes on', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { localStorage: new Device() });
    const soon = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const send = $fetch;
    vi.stubGlobal('$fetch', async (path: string, options: never) => {
      await soon(2_500);
      return send(path, options);
    });
    // One after another, these take ten seconds, which is longer than anybody waits for a single change.
    const box = new StudyOutbox(7);
    for (const id of ['1', '2']) {
      box.add(answer(id));
      box.add({ clientId: `later-${id}`, key: `card-${id}`, reviewedAt: 0, action: 'later' });
    }
    void deliverInTurn(box);
    // And so do those to the cards of their Anki, which are in the same numbers.
    const theirs = new Outbox(7, 'their-anki:', {
      reviews: () => soon(12_000).then(() => ({ results: [] })),
      undo: async () => {},
    });
    theirs.add(answer('3'));
    void deliverInTurn(theirs);

    let left: number[] = [];
    void sendWhatWaits(7).then(({ size }) => {
      left = [size, theirs.size];
    });
    await vi.advanceTimersByTimeAsync(11_900);
    expect([requests.length, box.size, left]).toEqual([4, 0, []]);
    await vi.advanceTimersByTimeAsync(200);
    expect([requests.length, left]).toEqual([4, [0, 0]]);
  });

  test('one that fails lets the next one try', async () => {
    vi.stubGlobal('window', { localStorage: new Device() });
    faults = [503];
    const box = new StudyOutbox(7);
    box.add(answer('1'));
    const [first, second] = await Promise.allSettled([deliverInTurn(box), deliverInTurn(new StudyOutbox(7))]);
    expect([first.status, second.status, box.size]).toEqual(['rejected', 'fulfilled', 0]);
    expect(requests).toEqual([['1'], ['1']]);
  });

  test('goes only once for the parts of a page that ask at once, and again for what comes later', async () => {
    vi.stubGlobal('window', { localStorage: new Device() });
    new StudyOutbox(7).add(answer('1'));
    faults = [503];
    const sizes = async () => (await Promise.all([sendWhatWaits(7), sendWhatWaits(7)])).map((box) => box.size);
    expect([await sizes(), requests]).toEqual([[1, 1], [['1']]]);
    expect([await sizes(), requests]).toEqual([
      [0, 0],
      [['1'], ['1']],
    ]);
  });
});

/** A dice that always rolls the same for one seed, so a failure can be looked at again. */
function dice(seed: number) {
  let state = seed;
  return (sides: number) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((state / 2 ** 32) * sides);
  };
}

test('whatever happens on the way, every answer reaches its owner once, and none that was taken back', async () => {
  for (let seed = 1; seed <= 300; seed++) {
    const roll = dice(seed);
    const server = new Server();
    /** Requests on their way, which arrive when the dice says so, in any order. */
    const onTheWay: Array<(end?: 'well') => void> = [];
    vi.stubGlobal(
      '$fetch',
      (path: string, { body }: { body: Parameters<Server['receive']>[1] }) =>
        new Promise((resolve, reject) => {
          const cookie = server.signedIn;
          onTheWay.push((end) => {
            const luck = end ? 9 : roll(10);
            if (luck === 0) return reject(new TypeError('it never left'));
            if (luck === 1) {
              // The page gives up on it, and it arrives later all the same.
              onTheWay.push(() => server.receive(path, body, cookie));
              return reject(new Error('timeout'));
            }
            const status = server.receive(path, body, cookie);
            if (luck === 2) reject(new TypeError('its reply was lost'));
            else if (status === 200) resolve({ results: [], undone: null });
            else reject(refusal(status));
          });
        }),
    );
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    const arrive = async (which: number, end?: 'well') => {
      onTheWay.splice(which, 1)[0]?.(end);
      await settle();
    };

    // Two tabs of one reader and one of another, on the same device.
    const device = new Device();
    const tabs = [7, 7, 8].map((reader) => ({ box: new StudyOutbox(reader, device), given: [] as string[] }));
    const counts: Record<number, Set<string>> = { 7: new Set(), 8: new Set() };
    for (let step = 0; step < 60; step++) {
      const tab = tabs[roll(3)] as (typeof tabs)[number];
      const mine = counts[tab.box.reader] as Set<string>;
      const event = roll(10);
      if (event < 3) {
        const id = `${seed}-${step}`;
        tab.box.add(answer(id));
        tab.given.push(id);
        mine.add(id);
      } else if (event === 3) {
        const last = tab.given.pop();
        if (last) {
          tab.box.undo(last);
          mine.delete(last);
        }
      } else if (event < 6) {
        void deliver(tab.box).catch(() => {});
        await settle();
      } else if (event === 6) {
        tab.box = new StudyOutbox(tab.box.reader, device);
        tab.given = [];
      } else if (event === 7) {
        server.signedIn = [7, 8, null][roll(3)] ?? null;
      } else if (onTheWay.length > 0) await arrive(roll(onTheWay.length));
    }

    // In the end each of them signs in with a good connection.
    while (onTheWay.length > 0) await arrive(0, 'well');
    for (const reader of [7, 8]) {
      server.signedIn = reader;
      const done = deliver(new StudyOutbox(reader, device));
      await settle();
      while (onTheWay.length > 0) await arrive(0, 'well');
      await done;
      expect(server.has(reader), `seed ${seed}, reader ${reader}`).toEqual([...(counts[reader] ?? [])].sort());
      expect(new StudyOutbox(reader, device).size).toBe(0);
    }
  }
});
