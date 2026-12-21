/**
 * Leaving the page cancels the requests in flight. They fail with no HTTP response, even when the server already
 * applied them, and that is not a fault with a fix.
 */
let leaving = false;
let watching = false;

function watchPageLeave(): void {
  if (watching || typeof window === 'undefined') return;
  watching = true;
  window.addEventListener('beforeunload', () => {
    leaving = true;
    // The page may stay after all (a cancelled navigation, a download link).
    setTimeout(() => {
      leaving = false;
    }, 5_000);
  });
  window.addEventListener('pagehide', () => {
    leaving = true;
  });
  window.addEventListener('pageshow', () => {
    leaving = false;
  });
}

watchPageLeave();

export function isPageLeaving(): boolean {
  return leaving;
}

/** For tests. */
export function setPageLeavingForTest(value: boolean): void {
  leaving = value;
}

/** Chrome, Firefox and Safari's messages for a fetch that got no answer. */
const NO_ANSWER = /^(Failed to fetch|NetworkError when attempting to fetch resource\.?|Load failed)$/;

/** A request that ended without an HTTP response: fetch's own TypeError, an abort, or the SDK's status 0. */
export function isUnansweredRequest(error: unknown): boolean {
  if (error instanceof TypeError) return NO_ANSWER.test(error.message);
  if (error instanceof DOMException) return error.name === 'AbortError';
  return (error as { status?: unknown } | null)?.status === 0;
}
