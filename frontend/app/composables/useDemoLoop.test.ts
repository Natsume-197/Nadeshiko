// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { defineComponent, h, onBeforeUnmount, onMounted, ref } from 'vue';
import { useDemoLoop } from './useDemoLoop';

let reduced = false;
let see: ((visible: boolean) => void) | undefined;
vi.stubGlobal('useMotionPreference', () => ({ prefersReducedMotion: () => reduced }));
vi.stubGlobal('onMounted', onMounted);
vi.stubGlobal('onBeforeUnmount', onBeforeUnmount);

beforeEach(() => {
  vi.useFakeTimers();
  reduced = false;
  see = undefined;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
        see = (visible) => callback([{ isIntersecting: visible }]);
      }
      observe() {}
      disconnect() {
        see = undefined;
      }
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
});

function demo() {
  const step = vi.fn();
  let stop = () => {};
  const it = mount(
    defineComponent({
      setup() {
        const box = ref<HTMLElement | null>(null);
        ({ stop } = useDemoLoop(box, step, 1000));
        return () => h('div', { ref: box });
      },
    }),
  );
  return { it, step, stop: () => stop() };
}

test('plays only while it is on the screen, until it is stopped', () => {
  const { step, stop } = demo();
  vi.advanceTimersByTime(3000);
  expect(step).not.toHaveBeenCalled();
  see?.(true);
  vi.advanceTimersByTime(2000);
  expect(step).toHaveBeenCalledTimes(2);
  see?.(false);
  vi.advanceTimersByTime(5000);
  expect(step).toHaveBeenCalledTimes(2);
  see?.(true);
  stop();
  vi.advanceTimersByTime(5000);
  expect(step).toHaveBeenCalledTimes(2);
});

test('leaves nothing running when it goes away, and never plays with reduced motion', () => {
  const { it, step } = demo();
  see?.(true);
  it.unmount();
  vi.advanceTimersByTime(5000);
  expect(step).not.toHaveBeenCalled();
  reduced = true;
  demo();
  expect(see).toBeUndefined();
});
