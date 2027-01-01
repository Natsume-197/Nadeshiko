// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { effectScope } from 'vue';
import type { StudyHome } from '@brigadasos/nadeshiko-shared/studyApi';
import {
  changesDone,
  hasChangedSince,
  keepHome,
  readBetweenChanges,
  readingsOfPage,
  sendChange,
  sendDeed,
  studyChanged,
} from './studyChanges';

/** The requests that are on their way, and how each ends. */
let going: Array<{ body?: object; arrive: (answer?: unknown) => void; fail: () => void }>;
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  localStorage.clear();
  going = [];
  const later = (_path: string, { body }: { body?: object } = {}) =>
    new Promise((arrive, fail) => going.push({ body, arrive, fail: () => fail(new Error('no')) }));
  vi.stubGlobal('$fetch', later);
});
afterEach(() => vi.useRealTimers());

/** Whether it is over after so long (ms). */
async function isOver(what: Promise<unknown>, ms = 0): Promise<boolean> {
  let over = false;
  void what.then(() => {
    over = true;
  });
  await vi.advanceTimersByTimeAsync(ms);
  return over;
}

test('what is read before the server has a change is old, and what is read then is not', async () => {
  const before = Date.now() - 1;
  const change = sendChange('/settings', { method: 'PATCH' });
  expect(hasChangedSince(before)).toBe(true);
  const meanwhile = Date.now() + 100;
  await vi.advanceTimersByTimeAsync(200);
  expect(hasChangedSince(meanwhile)).toBe(true);
  going[0]?.arrive({ saved: true });
  expect(await change).toEqual({ saved: true });
  expect([hasChangedSince(meanwhile), hasChangedSince(Date.now())]).toEqual([true, false]);
});

test('what is read next waits for the ones on their way, however they end, and for the ones that waited for them', async () => {
  void sendChange('/a', {}).catch(() => sendChange('/b', {}));
  const done = changesDone();
  going[0]?.fail();
  expect([await isOver(done), going.length]).toEqual([false, 2]);
  going[1]?.arrive();
  expect(await isOver(done)).toBe(true);
  expect(await isOver(changesDone())).toBe(true);
});

test('one that takes too long does not hold a page', async () => {
  void sendChange('/a', {});
  const done = changesDone();
  expect(await isOver(done, 2_900)).toBe(false);
  expect(await isOver(done, 100)).toBe(true);
  going[0]?.arrive();
});

test('what a page hears once it was left comes too late if something was done since', () => {
  const page = effectScope();
  const reading = page.run(readingsOfPage) as ReturnType<typeof readingsOfPage>;
  const isLate = reading();
  studyChanged();
  expect(isLate()).toBe(false);
  const last = reading();
  page.stop();
  expect([isLate(), last()]).toEqual([true, false]);
  studyChanged();
  expect(last()).toBe(true);
});

describe('what is read between changes', () => {
  /** What the server says, once it does. */
  let say: (found: string) => void;
  const read = vi.fn(() => new Promise<string>((resolve) => (say = resolve)));
  beforeEach(() => {
    read.mockClear();
  });

  test('has the ones that were on their way', async () => {
    void sendChange('/a', {});
    const found = readBetweenChanges(read);
    expect([await isOver(found, 500), read.mock.calls.length]).toEqual([false, 0]);
    going[0]?.arrive();
    await isOver(found);
    say('with it');
    expect(await found).toBe('with it');
  });

  test('is nothing when one goes out meanwhile, though it arrives before', async () => {
    const found = readBetweenChanges(read);
    await isOver(found);
    void sendChange('/a', {});
    going[0]?.arrive();
    await isOver(changesDone());
    say('with it or not');
    expect(await found).toBeNull();
  });

  test('is not even asked for when one does not arrive', async () => {
    void sendChange('/a', {});
    const found = readBetweenChanges(read);
    expect(await isOver(found, 3_000)).toBe(true);
    expect([await found, read.mock.calls.length]).toEqual([null, 0]);
    going[0]?.arrive();
  });
});

describe('something done to a card', () => {
  const home = { summary: 'as it is now' } as unknown as StudyHome;
  const deed = () => sendDeed('/reviews', { reader: 7, reviews: [] });

  test('asks for nothing more where nobody keeps the start page', async () => {
    const done = deed();
    expect(going[0]?.body).toEqual({ reader: 7, reviews: [] });
    going[0]?.arrive({ results: [] });
    expect(await done).toEqual({ results: [] });
  });

  describe('where somebody does', () => {
    const keep = vi.fn();
    beforeEach(() => {
      keep.mockClear();
      keepHome(keep);
    });

    test('brings it as it is after that', async () => {
      const done = deed();
      expect(going[0]?.body).toEqual({ reader: 7, reviews: [], home: true });
      going[0]?.arrive({ results: [], home });
      await done;
      expect(keep.mock.calls).toEqual([[home, 7]]);
    });

    test('asks for nothing while they do not want it', async () => {
      keepHome(keep, () => false);
      const done = deed();
      expect(going[0]?.body).toEqual({ reader: 7, reviews: [] });
      going[0]?.arrive({ results: [] });
      await done;
      expect(keep).not.toHaveBeenCalled();
    });

    test('brings nothing when the server does not say it, or it fails', async () => {
      const done = deed();
      going[0]?.arrive({ results: [] });
      await done;
      const failed = deed();
      going[1]?.fail();
      await expect(failed).rejects.toThrow();
      expect(keep).not.toHaveBeenCalled();
    });

    test('does not count with another change on its way, before it or after', async () => {
      const [first, second] = [deed(), deed()];
      // The second one could be saved before the first.
      expect(going[1]?.body).toEqual({ reader: 7, reviews: [] });
      going[0]?.arrive({ home });
      going[1]?.arrive({});
      await Promise.all([first, second]);
      expect(keep).not.toHaveBeenCalled();
      const alone = deed();
      going[2]?.arrive({ home });
      await alone;
      expect(keep).toHaveBeenCalledOnce();
    });
  });
});
