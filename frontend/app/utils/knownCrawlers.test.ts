import { describe, test, expect, vi } from 'vitest';
import {
  INPUT_SIGNAL_EVENTS,
  hasNoInput,
  inputSignalProperties,
  isKnownCrawler,
  onFirstInteraction,
  readInputSignals,
} from './knownCrawlers';

const WINDOWS_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36';
const MAC_CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6 Mobile/15E148 Safari/604.1';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Mobile Safari/537.36';

interface Input {
  hover?: boolean;
  coarse?: boolean;
  touch?: number;
}

/** A minimal window: only what the rule reads. */
function browser(
  innerWidth: number,
  innerHeight: number,
  userAgent: string,
  { hover = false, coarse = false, touch = 0 }: Input = {},
) {
  return {
    innerWidth,
    innerHeight,
    navigator: { userAgent, maxTouchPoints: touch },
    matchMedia: (query: string) =>
      ({
        matches: query === '(hover: hover)' ? hover : query === '(pointer: coarse)' ? coarse : false,
      }) as MediaQueryList,
  };
}

describe('the permalink crawler: 375×812 window, desktop browser, no input', () => {
  test('is recognised whatever its screen (2560×1600, 1920×1080, 1707×1067 are not read)', () => {
    expect(isKnownCrawler(browser(375, 812, WINDOWS_CHROME))).toBe(true);
  });

  test.each([
    ['a desktop reader with a mouse in a 375×812 window', browser(375, 812, WINDOWS_CHROME, { hover: true })],
    ['devtools iPhone emulation on a Mac (touch points)', browser(375, 812, MAC_CHROME, { touch: 3 })],
    ['a real iPhone', browser(375, 812, IPHONE, { coarse: true, touch: 5 })],
    ['an Android phone reporting no input', browser(375, 812, ANDROID)],
    ['a "no input" desktop with any other window', browser(1920, 961, WINDOWS_CHROME)],
    ['a window one pixel off', browser(375, 811, WINDOWS_CHROME)],
  ])('but %s is not', (_name, scope) => {
    expect(isKnownCrawler(scope)).toBe(false);
  });

  test('a browser whose signals cannot be read is never a crawler', () => {
    const scope = { ...browser(375, 812, WINDOWS_CHROME), matchMedia: undefined };
    expect(isKnownCrawler(scope)).toBe(false);
    expect(isKnownCrawler({ innerWidth: 375, innerHeight: 812, navigator: { maxTouchPoints: 0 } })).toBe(false);
  });

  test('nothing is suppressed where there is no window (SSR, tests)', () => {
    expect(isKnownCrawler(undefined)).toBe(false);
  });
});

describe('"no input"', () => {
  test('is no hover, no coarse pointer and no touch points', () => {
    expect(hasNoInput(readInputSignals(browser(1920, 961, WINDOWS_CHROME)))).toBe(true);
  });

  test.each([
    ['a mouse or trackpad', { hover: true }],
    ['a phone', { coarse: true, touch: 5 }],
    ['a touchscreen laptop', { hover: true, touch: 10 }],
  ])('is not %s', (_name, input) => {
    expect(hasNoInput(readInputSignals(browser(1440, 900, WINDOWS_CHROME, input)))).toBe(false);
  });

  test('unknown values never count as "no input"', () => {
    expect(hasNoInput({ hover: null, pointerCoarse: false, touchPoints: 0 })).toBe(false);
    expect(hasNoInput(readInputSignals(undefined))).toBe(false);
  });

  test('the signals ride the page load and dwell events under their existing property names', () => {
    expect(inputSignalProperties({ hover: false, pointerCoarse: false, touchPoints: 0 })).toEqual({
      bot_signal_hover: false,
      bot_signal_pointer_coarse: false,
      bot_signal_touch_points: 0,
    });
    expect([...INPUT_SIGNAL_EVENTS].sort()).toEqual(['$pageview', 'page_engaged', 'shared_link_read']);
  });
});

describe('the safety net: the first real interaction', () => {
  function fire(target: EventTarget, type: string, isTrusted: boolean) {
    const event = new Event(type);
    Object.defineProperty(event, 'isTrusted', { value: isTrusted });
    target.dispatchEvent(event);
  }

  test.each(['pointerdown', 'keydown', 'touchstart'])('runs the callback once on %s', (type) => {
    const target = new EventTarget();
    const callback = vi.fn();
    onFirstInteraction(callback, target);

    fire(target, type, true);
    fire(target, type, true);
    fire(target, 'keydown', true);

    expect(callback).toHaveBeenCalledTimes(1);
  });

  test('ignores events dispatched by script', () => {
    const target = new EventTarget();
    const callback = vi.fn();
    onFirstInteraction(callback, target);

    fire(target, 'pointerdown', false);

    expect(callback).not.toHaveBeenCalled();
  });

  test('can be cancelled', () => {
    const target = new EventTarget();
    const callback = vi.fn();
    const stop = onFirstInteraction(callback, target);

    stop();
    fire(target, 'pointerdown', true);

    expect(callback).not.toHaveBeenCalled();
  });
});
