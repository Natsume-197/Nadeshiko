/**
 * The steps a page's server render reports in its `Server-Timing` header (`server/plugins/07-server-timing.ts`), and
 * the browser reads back into `$web_vitals` (`app/plugins/rum.client.ts`). A fixed list, so the PostHog properties
 * stay bounded: `ssr` is the whole render, the rest are the lookups the title pages wait for.
 */
export const SERVER_TIMING_STEPS = [
  'ssr',
  'media',
  'episodes',
  'episode-stats',
  'grammar',
  'similar',
  'personal',
  'tracker',
  'sentences',
  'sentence-stats',
  'episode-words',
] as const;

export type ServerTimingStep = (typeof SERVER_TIMING_STEPS)[number];

export interface ServerTimingEntry {
  name: ServerTimingStep;
  dur: number;
}

/** The header value: `name;dur=12.3`, comma separated, longest kept when a step ran more than once. */
export function serverTimingHeader(entries: readonly ServerTimingEntry[]): string {
  const longest = new Map<ServerTimingStep, number>();
  for (const entry of entries) longest.set(entry.name, Math.max(longest.get(entry.name) ?? 0, entry.dur));
  return [...longest].map(([name, dur]) => `${name};dur=${Math.round(dur * 10) / 10}`).join(', ');
}

/** The reported steps as PostHog properties (`server_timing_episode_stats`), whole milliseconds. */
export function serverTimingProperties(
  entries: ReadonlyArray<{ name: string; duration: number }>,
): Record<string, number> {
  const known = new Set<string>(SERVER_TIMING_STEPS);
  const properties: Record<string, number> = {};
  for (const entry of entries) {
    if (!known.has(entry.name)) continue;
    properties[`server_timing_${entry.name.replace(/-/g, '_')}`] = Math.round(entry.duration);
  }
  return properties;
}
