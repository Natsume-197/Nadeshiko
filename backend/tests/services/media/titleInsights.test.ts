import { expect, test, vi } from 'vitest';
import { TitleInsights, addMinute } from '@app/services/media/titleInsights';

vi.mock('@config/elasticsearch', () => ({ client: {}, INDEX_NAME: 'mock' }));
vi.mock('@config/database', () => ({ AppDataSource: {} }));

test('counts vocabulary once per episode and scores distinct, non-ignored words', () => {
  const title = new TitleInsights(new Set([1]), new Set([9]));
  title.add(0, [1, 1]);
  title.add(0, [2, 2, 9]);
  title.add(3, [1, 2, 3]);
  title.add(3, [9]);
  const result = title.result(new Map([[0, 117]]));
  expect(result.episodes).toEqual([
    { episode: 0, fresh: 3, repeated: 0, understood: 1, one: 1, more: 0, difficulty: null, peak: null, wpm: 117 },
    { episode: 3, fresh: 1, repeated: 3, understood: 0, one: 0, more: 1, difficulty: null, peak: null, wpm: null },
  ]);
  expect(result.sampleSize).toBe(3);
  expect(result.curve).toEqual([
    { words: 0, readable: 1, byFrequency: 1 },
    { words: 2, readable: 3, byFrequency: 3 },
  ]);
});

test('limits only the projection sample', () => {
  const title = new TitleInsights(new Set([1]), new Set());
  for (let i = 0; i < 10001; i++) title.add(1, [1]);
  const result = title.result(new Map());
  expect(result.episodes[0]?.understood).toBe(10001);
  expect(result.sampled).toBe(true);
  expect(result.sampleSize).toBe(10000);
  expect(result.curve[0]?.readable).toBe(10000);
});

test('uses full counts for ranked coverage, thresholds and difficulty', () => {
  const title = new TitleInsights(
    new Set(),
    new Set(),
    new Map([
      [1, 500],
      [2, 4000],
    ]),
  );
  for (let i = 0; i < 9; i++) title.add(1, [1], 0);
  title.add(2, [2], 4030);
  title.add(3, []);
  const r = title.result(new Map());
  expect(r.difficulty).toEqual({ mean: 10, lexical: false, bands: [9, 0, 0, 0, 1] });
  expect(r.episodes.map((e) => e.difficulty)).toEqual([0, 100, null]);
  expect(r.coverage.find((p) => p.words === 500)?.pct).toBe(90);
  expect(r.goals.map((g) => g.words)).toEqual([500, 4000, 4000]);
});
test('places clips at minute boundaries and excludes ignored-only sentences', () => {
  const rows = new Map();
  const add = (ms: number, ids: number[]) => addMinute(rows, ms, String(ms), ids, new Set([1]), new Set([2]));
  add(0, [2]);
  add(59999, [1]);
  add(60000, [3, 3]);
  add(61000, [3, 4]);
  expect([...rows.values()]).toEqual([
    { minute: 0, counts: [1, 0, 0], clips: ['59999'] },
    { minute: 1, counts: [0, 1, 1], clips: ['60000', '61000'] },
  ]);
});

test('falls back to a distinct lexical score on indexes without difficulty', () => {
  const title = new TitleInsights(new Set(), new Set(), new Map([[1, 128]]));
  title.add(1, [1]);
  expect(title.result(new Map()).difficulty).toEqual({ lexical: true, mean: 44, bands: [0, 1, 0, 0, 0] });
});

test('retains the exact first crossing beyond the original 200-word window', () => {
  const title = new TitleInsights(new Set(), new Set());
  for (let i = 1; i <= 501; i++) title.add(1, [i]);
  const result = title.result(new Map());
  expect(result.curve.find((p) => p.words === 200)?.readable).toBe(200);
  expect(result.curve.find((p) => 100 * p.readable >= 85 * result.sampleSize)?.words).toBe(426);
  expect(result.curve.at(-1)?.byFrequency).toBe(501);
});
