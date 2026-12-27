// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { nextTick, reactive } from 'vue';
import { CARD_TOUCH } from '~/utils/cardFrame';
import { useAnswerTimer } from './useAnswerTimer';
import { useCardClock } from './useCardClock';

vi.stubGlobal('useAnswerTimer', useAnswerTimer);

/** The table of a review, whose cards only the clock turns and fails. */
const table = reactive({ card: 1, isNew: false, revealed: false, held: false, isResting: false });
const options = reactive({ showAfter: 0, failUnshown: false, failAfter: 0 });
let failed: number[];
let clock: ReturnType<typeof useCardClock>;
let page: ReturnType<typeof mount>;

function next() {
  table.card += 1;
  table.revealed = false;
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(table, { card: 1, isNew: false, revealed: false, held: false, isResting: false });
  Object.assign(options, { showAfter: 0, failUnshown: false, failAfter: 0 });
  failed = [];
  const state = {
    card: () => (table.isResting ? null : `card ${table.card}`),
    isNew: () => table.isNew,
    revealed: () => table.revealed,
    options: () => options,
    held: () => table.held,
    reveal: () => {
      table.revealed = true;
    },
    fail: () => {
      failed.push(table.card);
      next();
    },
    nobody: () => {
      table.isResting = true;
    },
  };
  page = mount({ setup: () => void (clock = useCardClock(state)), template: '<p />' });
});
afterEach(() => {
  page.unmount();
  vi.useRealTimers();
});
async function pass(seconds: number) {
  for (let ms = 0; ms < seconds * 1000; ms += 500) {
    await nextTick();
    vi.advanceTimersByTime(500);
  }
  await nextTick();
}
async function does(type: string) {
  document.body.dispatchEvent(new Event(type, { bubbles: true }));
  await nextTick();
}

test('an answer that shows by itself fails the word only for whoever wants it', async () => {
  options.showAfter = 10;
  await pass(10);
  expect([table.revealed, clock.late.value]).toEqual([true, false]);
  next();
  options.failUnshown = true;
  await pass(10);
  expect([table.revealed, clock.late.value]).toEqual([true, true]);
  next();
  await nextTick();
  expect(clock.late.value).toBe(false);
  // Faster than the clock.
  table.revealed = true;
  await pass(60);
  expect([clock.late.value, failed]).toEqual([false, []]);
});

test('a card that nobody answers is failed, once its answer has been in sight for that long', async () => {
  options.failAfter = 20;
  await pass(60);
  expect([table.revealed, clock.bar.value]).toEqual([false, null]);
  table.revealed = true;
  await pass(19.5);
  expect(failed).toEqual([]);
  await pass(0.5);
  expect(failed).toEqual([1]);
});

test('a word they see for the first time waits for them on both sides', async () => {
  Object.assign(options, { showAfter: 5, failUnshown: true, failAfter: 5 });
  table.isNew = true;
  await pass(60);
  expect([table.revealed, clock.bar.value]).toEqual([false, null]);
  table.revealed = true;
  await pass(60);
  expect([failed, clock.late.value, clock.bar.value]).toEqual([[], false, null]);
});

test.each(['pointerdown', 'keydown', 'wheel', 'touchmove', CARD_TOUCH])(
  'with %s the reader has the whole time again',
  async (type) => {
    options.failAfter = 20;
    table.revealed = true;
    await pass(15);
    await does(type);
    await pass(19.5);
    expect(failed).toEqual([]);
    await pass(0.5);
    expect(failed).toEqual([1]);
  },
);

test('moving the mouse gives no more time, and neither does a wheel that turns on more than once', async () => {
  options.failAfter = 20;
  table.revealed = true;
  await pass(15);
  await does('pointermove');
  await does('wheel');
  const { id } = clock.bar.value ?? {};
  for (let turn = 0; turn < 20; turn++) await does('wheel');
  expect(clock.bar.value?.id).toBe(id);
  page.unmount();
  await does('wheel');
  expect(clock.bar.value?.id).toBe(id);
});

test('with nobody there, one card is failed and the next one waits', async () => {
  Object.assign(options, { showAfter: 5, failAfter: 5 });
  await pass(10);
  expect([failed, table.isResting]).toEqual([[1], false]);
  await pass(60);
  expect([failed, table.isResting]).toEqual([[1], true]);
  // Back again.
  await does('pointermove');
  table.isResting = false;
  table.revealed = false;
  await pass(10);
  expect([failed, table.isResting]).toEqual([[1, 2], false]);
  // Whoever only looks and moves the mouse is there.
  await does('pointermove');
  await pass(10);
  expect([failed, table.isResting]).toEqual([[1, 2, 3], false]);
});

test('the time stands still while the reader is at something else', async () => {
  options.failAfter = 10;
  table.revealed = true;
  await pass(6);
  table.held = true;
  await pass(60);
  expect([failed, clock.running.value]).toEqual([[], false]);
  table.held = false;
  await pass(4);
  expect(failed).toEqual([1]);
});

test('each side draws its own time', async () => {
  Object.assign(options, { showAfter: 5, failAfter: 30 });
  await nextTick();
  const front = clock.bar.value;
  expect(front?.seconds).toBe(5);
  await pass(5);
  expect(clock.bar.value?.seconds).toBe(30);
  expect(clock.bar.value?.id).not.toBe(front?.id);
});

test('says when the answer has only just shown by itself', async () => {
  options.showAfter = 5;
  expect(clock.justShown()).toBe(false);
  await nextTick();
  vi.advanceTimersByTime(5_000);
  expect(clock.justShown()).toBe(true);
  vi.advanceTimersByTime(500);
  expect(clock.justShown()).toBe(false);
});
