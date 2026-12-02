/**
 * Telling the permalink crawler and other automation apart from readers, without losing a reader.
 *
 * WHY. Since 2026-09-17 one distributed crawler has loaded sentence permalinks and searches about
 * 2,000 times a day: each load a new identity on a new residential-looking IP, never a second visit,
 * never a play, export, login or any interaction (0 INP readings), enumerating search term × title ×
 * episode. It reports a 375×812 window -- a phone viewport -- inside desktop Chrome on Windows, at
 * first on a 2560×1600 screen and from 2026-11-26 also on 1920×1080 and 1707×1067. Over 2026-10-23 →
 * 11-14 it was 28% of all PostHog events. Plan and numbers: the operations docs,
 * plans/posthog-event-budget.md.
 *
 * "NO INPUT". The browser reports no hover, no coarse pointer and no touch points: no mouse, trackpad
 * or touchscreen. A desktop reader has hover; a phone, tablet or devtools phone emulation reports
 * touch. Every crawler load measured has been "no input"; outside crawlers it is a few dozen headless
 * browsers a week and perhaps a handful of people.
 *
 * THE RULE (2026-12-02):
 * - 375×812 window on a desktop OS and "no input" → analytics does not start. Over 11-15 → 12-03 that
 *   matched 27,742 identities, each with exactly one page view, none of which played, clicked a
 *   result, exported, downloaded, logged in or signed up.
 * - Safety net: if such a page gets a real click, tap or key press, analytics starts from then on.
 *   The crawler never interacts; a reader caught by mistake loses only that first page view.
 * - Any other "no input" load is counted as usual, its events tagged `suspected_bot: true` until the
 *   first interaction, so dashboards can leave it out (PostHog's test-account filter) without dropping
 *   a reader with an odd setup.
 * A browser whose signals cannot be read is never treated as a crawler.
 */
export const KNOWN_CRAWLER_FILTER_ACTIVE = true;

export interface InputSignals {
  hover: boolean | null;
  pointerCoarse: boolean | null;
  touchPoints: number | null;
}

type Scope = Pick<Window, 'innerWidth' | 'innerHeight'> & {
  navigator?: Partial<Pick<Navigator, 'maxTouchPoints' | 'userAgent'>>;
  matchMedia?: Window['matchMedia'];
};

function matches(scope: Scope, query: string): boolean | null {
  try {
    return typeof scope.matchMedia === 'function' ? scope.matchMedia(query).matches : null;
  } catch {
    return null;
  }
}

export function readInputSignals(scope: Scope | undefined = globalThis.window): InputSignals {
  if (!scope) return { hover: null, pointerCoarse: null, touchPoints: null };
  const touch = scope.navigator?.maxTouchPoints;
  return {
    hover: matches(scope, '(hover: hover)'),
    pointerCoarse: matches(scope, '(pointer: coarse)'),
    touchPoints: typeof touch === 'number' ? touch : null,
  };
}

/** No mouse, trackpad or touchscreen. Unknown values never count as "no input". */
export function hasNoInput(signals: InputSignals): boolean {
  return signals.hover === false && signals.pointerCoarse === false && signals.touchPoints === 0;
}

/** Windows, macOS, ChromeOS or desktop Linux, i.e. not a phone or tablet user agent. */
function isDesktopUserAgent(userAgent: string): boolean {
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(userAgent)) return false;
  return /Windows NT|Macintosh|CrOS|X11|Linux/i.test(userAgent);
}

const CRAWLER_WINDOW = { width: 375, height: 812 } as const;

/** The rule above: phone-sized window, desktop browser, no input. */
export function isKnownCrawler(scope: Scope | undefined = globalThis.window): boolean {
  if (!scope?.navigator?.userAgent) return false;
  if (scope.innerWidth !== CRAWLER_WINDOW.width || scope.innerHeight !== CRAWLER_WINDOW.height) return false;
  if (!isDesktopUserAgent(scope.navigator.userAgent)) return false;
  return hasNoInput(readInputSignals(scope));
}

/** The input signals as event properties, so a new crawler shape can be spotted in PostHog. */
export function inputSignalProperties(signals: InputSignals): Record<string, boolean | number | null> {
  return {
    bot_signal_hover: signals.hover,
    bot_signal_pointer_coarse: signals.pointerCoarse,
    bot_signal_touch_points: signals.touchPoints,
  };
}

/** Events that carry the input signals: one per page load, plus the dwell events. */
export const INPUT_SIGNAL_EVENTS: ReadonlySet<string> = new Set(['$pageview', 'page_engaged', 'shared_link_read']);

const INTERACTIONS = ['pointerdown', 'keydown', 'touchstart'] as const;

/**
 * Run `callback` once, on the first real (trusted) click, tap or key press.
 * @returns Cleanup that removes the listeners without running the callback.
 */
export function onFirstInteraction(
  callback: () => void,
  target: EventTarget | undefined = globalThis.window,
): () => void {
  if (!target) return () => {};
  const options = { capture: true, passive: true } as const;
  const stop = () => {
    for (const type of INTERACTIONS) target.removeEventListener(type, handler, options);
  };
  function handler(event: Event) {
    if (!event.isTrusted) return;
    stop();
    callback();
  }
  for (const type of INTERACTIONS) target.addEventListener(type, handler, options);
  return stop;
}
