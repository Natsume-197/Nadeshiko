// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { defineComponent } from 'vue';
import { useComingBack } from './useComingBack';

const run = vi.fn();
let isSeen: boolean;
let isIn: boolean;
enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.useFakeTimers();
  run.mockClear();
  [isSeen, isIn] = [true, true];
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (isSeen ? 'visible' : 'hidden'));
  vi.spyOn(document, 'hasFocus').mockImplementation(() => isIn);
  mount(defineComponent({ setup: () => useComingBack(run), render: () => null }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** The page is on screen or behind another tab, and its window is the one they are in or not. */
async function goTo(seen: boolean, inWindow: boolean): Promise<void> {
  if (seen !== isSeen) {
    isSeen = seen;
    document.dispatchEvent(new Event('visibilitychange'));
  }
  if (inWindow !== isIn) {
    isIn = inWindow;
    window.dispatchEvent(new Event(inWindow ? 'focus' : 'blur'));
  }
  await vi.advanceTimersByTimeAsync(2_000);
}

test('hears of whoever comes back from another tab, not of whoever leaves', async () => {
  await goTo(false, true);
  expect(run).not.toHaveBeenCalled();
  await goTo(true, true);
  expect(run).toHaveBeenCalledTimes(1);
});

test('and from another window that did not cover it', async () => {
  await goTo(true, false);
  expect(run).not.toHaveBeenCalled();
  await goTo(true, true);
  expect(run).toHaveBeenCalledTimes(1);
});

test('once, though they come back to both', async () => {
  await goTo(false, false);
  isSeen = true;
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(50);
  isIn = true;
  window.dispatchEvent(new Event('focus'));
  await vi.advanceTimersByTimeAsync(2_000);
  expect(run).toHaveBeenCalledTimes(1);
});
