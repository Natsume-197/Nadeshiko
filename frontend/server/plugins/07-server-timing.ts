import { type ServerTimingEntry, serverTimingHeader } from '#shared/utils/serverTiming';

/**
 * A page's `Server-Timing` header: the whole server render (`ssr`) and each lookup it waited for
 * (`app/utils/serverTimed.ts`). The browser reads it back into `$web_vitals`, so the time a reader waits can be split
 * into network, render and each lookup.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('request', (event) => {
    event.context.serverTimingStart = performance.now();
  });

  nitroApp.hooks.hook('render:response', (response, { event }) => {
    const start = event.context.serverTimingStart as number | undefined;
    if (start === undefined) return;
    const entries: ServerTimingEntry[] = [
      { name: 'ssr', dur: performance.now() - start },
      ...((event.context.serverTiming as ServerTimingEntry[] | undefined) ?? []),
    ];
    response.headers = { ...response.headers, 'Server-Timing': serverTimingHeader(entries) };
  });
});
