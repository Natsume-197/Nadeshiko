import { describe, expect, test, vi } from 'vitest';
import type { NuxtApp } from '#app';
import type { ServerTimingEntry } from '#shared/utils/serverTiming';
import { serverTimed, timeInto } from './serverTimed';

describe('timeInto', () => {
  test('notes how long each lookup took, even one that failed', async () => {
    vi.spyOn(performance, 'now')
      .mockReturnValueOnce(100)
      .mockReturnValueOnce(350)
      .mockReturnValueOnce(400)
      .mockReturnValueOnce(410);
    const context: { serverTiming?: ServerTimingEntry[] } = {};

    expect(await timeInto(context, 'media', async () => 'title')).toBe('title');
    await expect(timeInto(context, 'similar', () => Promise.reject(new Error('down')))).rejects.toThrow('down');

    expect(context.serverTiming).toEqual([
      { name: 'media', dur: 250 },
      { name: 'similar', dur: 10 },
    ]);
    vi.restoreAllMocks();
  });
});

describe('serverTimed', () => {
  test('in the browser only runs the lookup', async () => {
    const context: { serverTiming?: unknown } = {};
    const nuxtApp = { ssrContext: { event: { context } } } as unknown as NuxtApp;
    expect(await serverTimed(nuxtApp, 'episodes', async () => 3)).toBe(3);
    expect(context.serverTiming).toBeUndefined();
  });
});
