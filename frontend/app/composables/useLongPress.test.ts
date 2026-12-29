// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useLongPress } from './useLongPress';

const held = vi.fn();
const tap = vi.fn(() => false);
const opened = vi.fn();
function link() {
  const wrapper = mount({
    setup: () => {
      const { clickCapture, ...touch } = useLongPress(held, tap);
      return { clickCapture, touch, open: (event: Event) => event.defaultPrevented || opened() };
    },
    template: '<a href="#" v-on="touch" @click.capture="clickCapture" @click="open">a card</a>',
  });
  // Vue does not hear what happens in the same moment that it began to listen.
  vi.advanceTimersByTime(1);
  const pointer = (type: string, more: PointerEventInit = {}) =>
    wrapper.element.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', cancelable: true, ...more }));
  const click = () => wrapper.element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  return { wrapper, pointer, click };
}

beforeEach(() => {
  vi.useFakeTimers();
  held.mockClear();
  opened.mockClear();
  tap.mockReset().mockReturnValue(false);
});
afterEach(() => vi.useRealTimers());

describe('a finger', () => {
  test('that stays does the other thing, and what follows it does not open the link', () => {
    const { pointer, click } = link();
    pointer('pointerdown');
    vi.advanceTimersByTime(500);
    expect(held).toHaveBeenCalledOnce();
    pointer('pointerup');
    click();
    expect(opened).not.toHaveBeenCalled();

    // The next one is another one.
    pointer('pointerdown');
    pointer('pointerup');
    click();
    expect(opened).toHaveBeenCalledOnce();
    expect(held).toHaveBeenCalledOnce();
  });

  test('that leaves soon opens the link, unless it was taken care of', () => {
    const { pointer, click } = link();
    pointer('pointerdown');
    pointer('pointerup');
    click();
    vi.advanceTimersByTime(500);
    expect(held).not.toHaveBeenCalled();
    expect(opened).toHaveBeenCalledOnce();

    tap.mockReturnValue(true);
    pointer('pointerdown');
    pointer('pointerup');
    click();
    expect(opened).toHaveBeenCalledOnce();
  });

  test('that moves is going through the page', () => {
    const { pointer } = link();
    pointer('pointerdown', { clientY: 100 });
    pointer('pointermove', { clientY: 104 });
    pointer('pointermove', { clientY: 130 });
    vi.advanceTimersByTime(500);
    expect(held).not.toHaveBeenCalled();
  });

  test('does not bring the menu that the browser has for a link', () => {
    const { pointer, wrapper } = link();
    pointer('pointerdown');
    const menu = new MouseEvent('contextmenu', { cancelable: true });
    wrapper.element.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
  });
});

test('a mouse does what it always did, however long it stays', () => {
  const { pointer, click, wrapper } = link();
  tap.mockReturnValue(true);
  pointer('pointerdown', { pointerType: 'mouse' });
  vi.advanceTimersByTime(900);
  const menu = new MouseEvent('contextmenu', { cancelable: true });
  wrapper.element.dispatchEvent(menu);
  pointer('pointerup', { pointerType: 'mouse' });
  click();
  expect(held).not.toHaveBeenCalled();
  expect(tap).not.toHaveBeenCalled();
  expect(menu.defaultPrevented).toBe(false);
  expect(opened).toHaveBeenCalledOnce();
});

test('nothing happens once it is gone', () => {
  const { pointer, wrapper } = link();
  pointer('pointerdown');
  wrapper.unmount();
  vi.advanceTimersByTime(500);
  expect(held).not.toHaveBeenCalled();
});
