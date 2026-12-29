import { USUAL_PACE } from '@brigadasos/nadeshiko-shared/studyPace';
import { flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type EffectScope, effectScope, shallowRef } from 'vue';
import { settings } from '../../test/study-fixtures';
import { askDay, decksAhead, workOut } from '~/utils/studyAhead/day';
import { useDaysAhead } from './useDaysAhead';

/** The worker, in the same thread. It answers when the test says so. */
class NearWorker {
  static last: NearWorker;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminate = vi.fn();
  asked: string[] = [];

  constructor() {
    NearWorker.last = this;
  }

  postMessage(asked: string) {
    this.asked.push(asked);
  }

  async answer() {
    this.onmessage?.({ data: workOut(this.asked.at(-1) ?? '') });
    await flushPromises();
  }
}

/** The day of a goal, with so many new words. */
const day = (goal: number, newPerDay = 10) =>
  askDay(decksAhead(settings({ newPerDay, retention: goal / 100 }), []), USUAL_PACE);
const asked = shallowRef<ReadonlyMap<number, string>>(new Map());
const both = (newPerDay?: number) => new Map([75, 95].map((goal) => [goal, day(goal, newPerDay)]));

let page: EffectScope;
const start = () => page.run(() => useDaysAhead(() => asked.value)) as ReturnType<typeof useDaysAhead>;
const known = (text: string) => ({ asked: text, day: workOut(text) });

beforeEach(() => {
  page = effectScope();
  asked.value = both();
});
afterEach(() => {
  page.stop();
  vi.unstubAllGlobals();
});

describe('days to come', () => {
  test('are worked out away from the page, and each one is there as soon as it comes', async () => {
    vi.stubGlobal('Worker', NearWorker);
    const days = start();
    const worker = NearWorker.last;
    expect(worker.asked).toEqual([day(75)]);
    expect(days.size).toBe(0);
    await worker.answer();
    expect([...days]).toEqual([[75, known(day(75))]]);
    expect(worker.asked).toEqual([day(75), day(95)]);
    await worker.answer();
    expect(days.get(95)).toEqual(known(day(95)));
    expect(worker.asked).toHaveLength(2);
  });

  test('stay as they were until the new ones come, and what is not wanted any more is not worked out', async () => {
    vi.stubGlobal('Worker', NearWorker);
    const days = start();
    const worker = NearWorker.last;
    asked.value = both(20);
    await flushPromises();
    asked.value = both(30);
    await flushPromises();
    // One at a time.
    expect(worker.asked).toEqual([day(75)]);
    await worker.answer();
    expect(days.get(75)).toEqual(known(day(75)));
    await worker.answer();
    await worker.answer();
    expect(worker.asked).toEqual([day(75), day(75, 30), day(95, 30)]);
    expect([...days.values()]).toEqual([known(day(75, 30)), known(day(95, 30))]);
    // The same ones again are known already.
    asked.value = both(30);
    await flushPromises();
    expect(worker.asked).toHaveLength(3);
  });

  test.each([
    ['there is no worker', undefined],
    [
      'the worker does not start',
      class extends NearWorker {
        override postMessage(text: string) {
          super.postMessage(text);
          queueMicrotask(() => this.onerror?.());
        }
      },
    ],
  ])('are worked out by the page where %s', async (_, Worker) => {
    vi.stubGlobal('Worker', Worker);
    const days = start();
    await vi.waitFor(() => expect(days.size).toBe(2));
    expect([...days.values()]).toEqual([known(day(75)), known(day(95))]);
    if (Worker) {
      expect(NearWorker.last.asked).toEqual([day(75)]);
      expect(NearWorker.last.terminate).toHaveBeenCalled();
    }
  });

  test.each([
    ['worker', NearWorker],
    ['page', undefined],
  ])('are not worked out by the %s once they are not on the screen', async (_, Worker) => {
    vi.stubGlobal('Worker', Worker);
    const days = start();
    await flushPromises();
    page.stop();
    if (Worker) expect(NearWorker.last.terminate).toHaveBeenCalled();
    asked.value = both(20);
    await new Promise((done) => setTimeout(done, 20));
    expect(days.size).toBe(0);
  });
});
