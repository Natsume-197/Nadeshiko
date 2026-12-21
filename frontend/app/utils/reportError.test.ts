// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { setPageLeavingForTest } from './pageLeave';
import { reportError } from './reportError';

const posthog = vi.hoisted(() => ({ captureException: vi.fn(), capture: vi.fn() }));
vi.mock('~/utils/posthogClient', () => ({ posthog, isAnalyticsEnabled: () => true }));

afterEach(() => {
  setPageLeavingForTest(false);
  vi.clearAllMocks();
});

describe('a request the page cut off on its way out', () => {
  // 3bd7d649: leaving cancelled a background Anki refresh the server had already applied, and it was filed as a fault.
  test('is counted, not filed as an exception', () => {
    setPageLeavingForTest(true);
    reportError('vocabulary.importAnki', new TypeError('Failed to fetch'));

    expect(posthog.captureException).not.toHaveBeenCalled();
    expect(posthog.capture).toHaveBeenCalledWith('request_cut_off_by_page_leave', { source: 'vocabulary.importAnki' });
  });

  test.each([
    ['Safari', new TypeError('Load failed')],
    ['Firefox', new TypeError('NetworkError when attempting to fetch resource.')],
    ['an abort', new DOMException('The operation was aborted.', 'AbortError')],
    ['the SDK with no response', Object.assign(new Error('fetch failed'), { status: 0 })],
  ])('is recognised from %s', (_from, error) => {
    setPageLeavingForTest(true);
    reportError('search:track-activity-failed', error);
    expect(posthog.captureException).not.toHaveBeenCalled();
  });
});

describe('still filed as an exception', () => {
  test('the same failure while the page stays', () => {
    reportError('vocabulary.importAnki', new TypeError('Failed to fetch'));
    expect(posthog.captureException).toHaveBeenCalledOnce();
  });

  test('a fault in our code while the page is being left', () => {
    setPageLeavingForTest(true);
    reportError('player:audio-play-failed', new TypeError("Cannot read properties of undefined (reading 'play')"));
    expect(posthog.captureException).toHaveBeenCalledOnce();
  });

  test('an HTTP error answered while the page is being left', () => {
    setPageLeavingForTest(true);
    reportError('vocabulary.importAnki', Object.assign(new Error('Internal Server Error'), { status: 500 }));
    expect(posthog.captureException).toHaveBeenCalledOnce();
  });
});
