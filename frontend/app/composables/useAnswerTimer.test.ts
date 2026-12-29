// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import { useAnswerTimer } from './useAnswerTimer';

const seconds = ref(10);
const front = ref<string | null>(null);
const held = ref(false);
const done = vi.fn();
let timer: ReturnType<typeof useAnswerTimer>;
let page: ReturnType<typeof mount>;

beforeEach(() => {
  vi.useFakeTimers();
  seconds.value = 10;
  front.value = 'one';
  held.value = false;
  done.mockReset();
  const state = { seconds: () => seconds.value, front: () => front.value, held: () => held.value, done };
  page = mount({ setup: () => void (timer = useAnswerTimer(state)), template: '<p />' });
});
afterEach(() => {
  page.unmount();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
async function pass(ms: number) {
  await nextTick();
  vi.advanceTimersByTime(ms);
}
const seen = (is: boolean) => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(!is);
  document.dispatchEvent(new Event('visibilitychange'));
};

test('the answer shows once its seconds are up, once for each front', async () => {
  await pass(9_999);
  expect(done).not.toHaveBeenCalled();
  await pass(1);
  expect(done).toHaveBeenCalledTimes(1);
  await pass(60_000);
  expect(done).toHaveBeenCalledTimes(1);
  front.value = 'two';
  await pass(10_000);
  expect(done).toHaveBeenCalledTimes(2);
});

test('the reader who was faster has the whole time for the next one', async () => {
  await pass(7_000);
  front.value = null;
  await pass(20_000);
  front.value = 'two';
  await pass(9_999);
  expect(done).not.toHaveBeenCalled();
  await pass(1);
  expect(done).toHaveBeenCalledTimes(1);
});

test('the time stands still while something is open, or the page is not seen', async () => {
  await pass(4_000);
  held.value = true;
  await pass(60_000);
  expect([timer.running.value, done.mock.calls.length]).toEqual([false, 0]);
  held.value = false;
  await pass(3_000);
  seen(false);
  await pass(60_000);
  seen(true);
  await pass(2_999);
  expect(done).not.toHaveBeenCalled();
  await pass(1);
  expect(done).toHaveBeenCalledTimes(1);
});

test('without seconds it is up to the reader, and leaving the page ends it', async () => {
  seconds.value = 0;
  await pass(600_000);
  expect([timer.front.value, done.mock.calls.length]).toEqual([null, 0]);
  seconds.value = 5;
  await pass(1_000);
  expect(timer.front.value).toBe('one');
  page.unmount();
  await pass(60_000);
  expect(done).not.toHaveBeenCalled();
});
