import { expect, test, vi } from 'vitest';
import {
  EpisodeTimelineBuilder,
  TitleCorpusBuilder,
  episodeMinutes,
  forgetTitleFigures,
  readerInsights,
  readerTimeline,
  titleInsights,
} from '@app/services/media/titleInsights';
import { LegacyTitleInsights, legacyAddMinute } from './legacyTitleInsights';

vi.mock('@config/elasticsearch', () => ({ client: {}, INDEX_NAME: 'mock' }));
vi.mock('@config/database', () => ({ AppDataSource: {} }));

/** The old one-pass interface, now a shared corpus read for one reader. */
function title(known: ReadonlySet<number>, ignored: ReadonlySet<number>, ranks?: ReadonlyMap<number, number>) {
  const builder = new TitleCorpusBuilder(ranks);
  return {
    add: (episode: number, ids: number[], score?: number) => builder.add(episode, ids, score),
    result: (speeds: Map<number, number>) => readerInsights(builder.build(speeds), known, ignored),
  };
}

test('counts vocabulary once per episode and scores distinct, non-ignored words', () => {
  const t = title(new Set([1]), new Set([9]));
  t.add(0, [1, 1]);
  t.add(0, [2, 2, 9]);
  t.add(3, [1, 2, 3]);
  t.add(3, [9]);
  const result = t.result(new Map([[0, 117]]));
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
  const t = title(new Set([1]), new Set());
  for (let i = 0; i < 10001; i++) t.add(1, [1]);
  const result = t.result(new Map());
  expect(result.episodes[0]?.understood).toBe(10001);
  expect(result.sampled).toBe(true);
  expect(result.sampleSize).toBe(10000);
  expect(result.curve[0]?.readable).toBe(10000);
});

test('uses full counts for ranked coverage, thresholds and difficulty', () => {
  const t = title(
    new Set(),
    new Set(),
    new Map([
      [1, 500],
      [2, 4000],
    ]),
  );
  for (let i = 0; i < 9; i++) t.add(1, [1], 0);
  t.add(2, [2], 4030);
  t.add(3, []);
  const r = t.result(new Map());
  expect(r.difficulty).toEqual({ mean: 10, lexical: false, bands: [9, 0, 0, 0, 1] });
  expect(r.episodes.map((e) => e.difficulty)).toEqual([0, 100, null]);
  expect(r.coverage.find((p) => p.words === 500)?.pct).toBe(90);
  expect(r.goals.map((g) => g.words)).toEqual([500, 4000, 4000]);
});

test('places clips at minute boundaries and excludes ignored-only sentences', () => {
  const timeline = new EpisodeTimelineBuilder();
  timeline.add(0, '0', [2]);
  timeline.add(59999, '59999', [1]);
  timeline.add(60000, '60000', [3, 3]);
  timeline.add(61000, '61000', [3, 4]);
  expect(readerTimeline(timeline.build(), new Set([1]), new Set([2])).minutes).toEqual([
    { minute: 0, counts: [1, 0, 0], clips: ['59999'] },
    { minute: 1, counts: [0, 1, 1], clips: ['60000', '61000'] },
  ]);
});

test('falls back to a distinct lexical score on indexes without difficulty', () => {
  const t = title(new Set(), new Set(), new Map([[1, 128]]));
  t.add(1, [1]);
  expect(t.result(new Map()).difficulty).toEqual({ lexical: true, mean: 44, bands: [0, 1, 0, 0, 0] });
});

test('retains the exact first crossing beyond the original 200-word window', () => {
  const t = title(new Set(), new Set());
  for (let i = 1; i <= 501; i++) t.add(1, [i]);
  const result = t.result(new Map());
  expect(result.curve.find((p) => p.words === 200)?.readable).toBe(200);
  expect(result.curve.find((p) => 100 * p.readable >= 85 * result.sampleSize)?.words).toBe(426);
  expect(result.curve.at(-1)?.byFrequency).toBe(501);
});

function random(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 48271) + 1) % 2147483647;
    return Math.abs(state) / 2147483647;
  };
}

interface Sentence {
  episode: number;
  ms: number;
  id: string;
  ids: number[];
  score?: number;
}

function fakeTitle(seed: number, sentences: number, scored: boolean) {
  const next = random(seed);
  const rows: Sentence[] = [];
  let episode = 1;
  for (let i = 0; i < sentences; i++) {
    if (next() < 0.004) episode += 1 + Math.floor(next() * 3);
    const length = Math.floor(next() * next() * 12);
    const ids = Array.from({ length }, () => 1 + Math.floor(next() * next() * 900));
    rows.push({
      episode,
      ms: Math.floor(next() * 1_500_000) - 2000,
      id: `s${i}`,
      ids,
      score: scored && next() < 0.9 ? Math.floor(next() * 4500) : undefined,
    });
  }
  const ranks = new Map(Array.from({ length: 700 }, (_, i) => [i + 1, 1 + Math.floor(next() * 20000)] as const));
  const speeds = new Map(Array.from({ length: episode }, (_, i) => [i + 1, 80 + Math.floor(next() * 200)] as const));
  return { rows, ranks, speeds };
}

function reader(seed: number) {
  const next = random(seed);
  const share = next();
  const known = new Set<number>();
  const ignored = new Set<number>();
  for (let id = 1; id <= 900; id++) {
    const roll = next();
    if (roll < share) known.add(id);
    else if (roll < share + 0.05) ignored.add(id);
  }
  return { known, ignored };
}

test.each([
  { name: 'a scored title', seed: 3, sentences: 4000, scored: true },
  { name: 'an older index without difficulty', seed: 5, sentences: 3000, scored: false },
  { name: 'a title past the projection sample', seed: 11, sentences: 24000, scored: true },
])(
  'one shared corpus gives every reader the figures computed before caching, for $name',
  ({ seed, sentences, scored }) => {
    const { rows, ranks, speeds } = fakeTitle(seed, sentences, scored);
    const builder = new TitleCorpusBuilder(ranks);
    for (const row of rows) builder.add(row.episode, row.ids, row.score);
    const corpus = builder.build(speeds);
    for (const readerSeed of [1, 2, 3, 4]) {
      const { known, ignored } = reader(seed * 10 + readerSeed);
      const legacy = new LegacyTitleInsights(known, ignored, ranks);
      for (const row of rows) legacy.add(row.episode, row.ids, row.score);
      const figures = readerInsights(corpus, known, ignored);
      expect(figures.sampled).toBe(sentences > 20000);
      expect(JSON.stringify(figures)).toBe(JSON.stringify(legacy.result(speeds)));
    }
  },
);

test('one shared episode timeline gives every reader the minutes computed before caching', () => {
  const { rows } = fakeTitle(7, 3000, true);
  const builder = new EpisodeTimelineBuilder();
  for (const row of rows) builder.add(row.ms, row.id, row.ids);
  const timeline = builder.build();
  for (const readerSeed of [1, 2, 3]) {
    const { known, ignored } = reader(70 + readerSeed);
    const legacy = new Map();
    for (const row of rows) legacyAddMinute(legacy, row.ms, row.id, row.ids, known, ignored);
    expect(JSON.stringify(readerTimeline(timeline, known, ignored))).toBe(
      JSON.stringify({ minutes: [...legacy.values()] }),
    );
  }
});

test('loads a title once for every reader until its sentences change', async () => {
  const load = vi.fn(async () => {
    const builder = new TitleCorpusBuilder();
    builder.add(1, [1, 2]);
    return builder.build(new Map());
  });
  const [first, second] = await Promise.all([
    titleInsights(101, new Set([1, 2]), new Set(), load),
    titleInsights(101, new Set([1]), new Set(), load),
  ]);
  const third = await titleInsights(101, new Set(), new Set(), load);
  expect(load).toHaveBeenCalledTimes(1);
  expect([first, second, third].map((r) => r.episodes[0])).toMatchObject([
    { understood: 1, one: 0, more: 0 },
    { understood: 0, one: 1, more: 0 },
    { understood: 0, one: 0, more: 1 },
  ]);

  forgetTitleFigures(101);
  await titleInsights(101, new Set(), new Set(), load);
  expect(load).toHaveBeenCalledTimes(2);
});

test('loads an episode timeline once for every reader', async () => {
  const load = vi.fn(async () => {
    const builder = new EpisodeTimelineBuilder();
    builder.add(0, 'a', [1]);
    return builder.build();
  });
  const known = await episodeMinutes(102, 1, new Set([1]), new Set(), load);
  const unknown = await episodeMinutes(102, 1, new Set(), new Set(), load);
  expect(load).toHaveBeenCalledTimes(1);
  expect(known.minutes[0]?.counts).toEqual([1, 0, 0]);
  expect(unknown.minutes[0]?.counts).toEqual([0, 1, 0]);
});
