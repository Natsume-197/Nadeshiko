import { useDocumentVisibility, useThrottleFn, useWindowFocus } from '@vueuse/core';

/** Runs when the reader comes back to this tab, or to its window from another one, which may never have covered it. */
export function useComingBack(run: () => unknown): void {
  // Whoever comes back to a tab comes back to its window too, and that is once.
  const once = useThrottleFn(run, 1_000, false);
  watch([useDocumentVisibility(), useWindowFocus()], ([seen, isIn], [seenBefore, wasIn]) => {
    if (seen === 'visible' && (seenBefore !== 'visible' || (isIn && !wasIn))) void once();
  });
}
