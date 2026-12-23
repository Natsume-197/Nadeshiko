import { describe, expect, test } from 'vitest';
import { serverTimingHeader, serverTimingProperties } from './serverTiming';

describe('serverTimingHeader', () => {
  test('lists each step once, the longest run, rounded to a tenth of a millisecond', () => {
    expect(
      serverTimingHeader([
        { name: 'ssr', dur: 2150.234 },
        { name: 'media', dur: 12.04 },
        { name: 'media', dur: 30.56 },
      ]),
    ).toBe('ssr;dur=2150.2, media;dur=30.6');
  });

  test('is empty when nothing was timed', () => {
    expect(serverTimingHeader([])).toBe('');
  });
});

describe('serverTimingProperties', () => {
  test('keeps only the known steps, as whole milliseconds with underscores', () => {
    expect(
      serverTimingProperties([
        { name: 'episode-stats', duration: 1830.7 },
        { name: 'cfEdge', duration: 5 },
      ]),
    ).toEqual({ server_timing_episode_stats: 1831 });
  });
});
