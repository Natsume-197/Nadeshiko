import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchMock, logger } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock('~~/server/utils/logger', () => ({ logger }));
vi.stubGlobal('useRuntimeConfig', () => ({ backendInternalUrl: 'http://backend', internalProxySecret: 'x' }));
vi.stubGlobal('$fetch', fetchMock);

const { kanjiBriefs, resetKanjiBriefs } = await import('./kanjiBriefs');

const LIST = {
  kanji: [
    { character: '商', grade: 3, jlpt: 3, frequency: 1, reading: 'ショウ', meaning: 'make a deal' },
    { character: '売', grade: 2, jlpt: 4, frequency: 2, reading: 'バイ', meaning: 'sell' },
  ],
};

describe('kanji briefs for the word entry', () => {
  beforeEach(() => {
    resetKanjiBriefs();
    fetchMock.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('gives each kanji of the words its reading and meaning, from one load of the list', async () => {
    fetchMock.mockResolvedValue(LIST);

    expect(await kanjiBriefs(['商売', '売商'])).toEqual({
      商: {
        reading: 'ショウ',
        meaning: 'make a deal',
        readings: ['ショウ'],
        allReadings: ['ショウ'],
        meanings: ['make a deal'],
        jlpt: 3,
      },
      売: { reading: 'バイ', meaning: 'sell', readings: ['バイ'], allReadings: ['バイ'], meanings: ['sell'], jlpt: 4 },
    });
    await kanjiBriefs(['売る']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to the kanji card for non-joyo kanji missing from the index list', async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/v1/dictionary/kanji')) return Promise.resolve(LIST);
      return Promise.resolve({
        readings: [
          { kind: 'on', reading: 'チ' },
          { kind: 'kun', reading: 'すだま' },
        ],
        meanings: ['mountain spirits'],
        jlpt: null,
      });
    });

    expect(await kanjiBriefs(['魑'])).toEqual({
      魑: {
        reading: 'チ',
        meaning: 'mountain spirits',
        readings: ['チ', 'すだま'],
        allReadings: ['チ', 'すだま'],
        meanings: ['mountain spirits'],
        jlpt: null,
      },
    });
  });

  it('asks nothing for a word without kanji, and gives up quietly when the list cannot load', async () => {
    expect(await kanjiBriefs(['たべる'])).toEqual({});
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockRejectedValue(new Error('down'));
    expect(await kanjiBriefs(['商売'])).toEqual({});
    expect(logger.warn).toHaveBeenCalled();
  });
});
