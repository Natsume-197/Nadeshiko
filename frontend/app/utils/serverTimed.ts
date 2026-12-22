import type { NuxtApp } from '#app';
import type { ServerTimingEntry, ServerTimingStep } from '#shared/utils/serverTiming';

/** Run `run` and add how long it took to the request's timings (`context.serverTiming`). */
export async function timeInto<T>(
  context: object,
  name: ServerTimingStep,
  run: () => Promise<T>,
): Promise<T> {
  const start = performance.now();
  try {
    return await run();
  } finally {
    const timed = context as { serverTiming?: ServerTimingEntry[] };
    const entries = timed.serverTiming ?? [];
    entries.push({ name, dur: performance.now() - start });
    timed.serverTiming = entries;
  }
}

/**
 * Run one lookup of a server render and note how long it took for the page's `Server-Timing` header
 * (`server/plugins/07-server-timing.ts`). In the browser, or outside a render, it only runs the lookup.
 */
export function serverTimed<T>(nuxtApp: NuxtApp, name: ServerTimingStep, run: () => Promise<T>): Promise<T> {
  const event = import.meta.server ? nuxtApp.ssrContext?.event : undefined;
  return event ? timeInto(event.context, name, run) : run();
}
