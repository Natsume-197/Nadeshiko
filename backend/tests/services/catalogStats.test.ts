import { expect, test, vi } from 'vitest';
import type { Media } from '@app/models/Media';
import { fillCatalogStats } from '@app/services/media/catalogStats';

const aggregate = vi.hoisted(() => vi.fn());
vi.mock('@app/services/search/SegmentDocument', () => ({ SegmentDocument: { mediaComprehensionStats: aggregate } }));
vi.mock('@config/log', () => ({ logger: { warn: vi.fn() } }));
vi.mock('@config/telemetry', () => ({ getMeter: vi.fn() }));

const row = (id: number) => ({ id, segmentCount: 50 }) as Media;
const figures = {
  wordCount: 210,
  characterCount: 960,
  uniqueWordCount: 75,
  avgSentenceLength: 19.2,
};

test('fills only missing public figures in one batch and reuses them on the title page', async () => {
  const book = row(1);
  book.wordCount = 212;
  const show = row(2);
  const complete = Object.assign(row(3), figures);
  const entry = { ...figures, totalRated: 48, knownWordPct: 0, i0Count: 0 };
  aggregate.mockResolvedValueOnce(
    new Map([
      [1, entry],
      [2, entry],
    ]),
  );
  await fillCatalogStats([book, show, complete]);
  expect(aggregate).toHaveBeenCalledWith([1, 2], [], []);
  expect(book).toMatchObject({ ...figures, wordCount: 212 });
  expect(show).toEqual({ ...row(2), ...figures });
  const detail = row(2);
  await fillCatalogStats([detail]);
  expect(detail).toEqual(show);
  expect(aggregate).toHaveBeenCalledTimes(1);
});

test('an unavailable index leaves the catalog usable and does not invent zeros', async () => {
  const book = row(4);
  aggregate.mockRejectedValueOnce(new Error('offline'));
  await fillCatalogStats([book]);
  expect(book.wordCount).toBeNull();
  expect(book.segmentCount).toBe(50);
});

test('complete titles skip the search index', async () => {
  aggregate.mockClear();
  await fillCatalogStats([Object.assign(row(5), figures)]);
  expect(aggregate).not.toHaveBeenCalled();
});
