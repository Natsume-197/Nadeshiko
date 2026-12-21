// The figures as computed before they were cached per title, kept verbatim as the oracle the cached path must match.
import { computeEpisodeImpact, type EpisodeSentenceInput } from '@app/services/media/episodeImpact';
import type { InsightRow } from '@app/services/media/titleInsights';

const MAX_PROJECTION_ROWS = 10000;

// Use the same rarity + grammar score as the sentence difficulty sort.
// Group at tiers 28, 36, 44 and 52 (roughly ranks 128, 512, 2048 and 8192).
class Difficulty {
  sum = 0;
  count = 0;
  peak = 0;
  bands = [0, 0, 0, 0, 0];
  add(score: number) {
    const band = Math.min(4, Math.max(0, Math.floor((score / 64 - 20) / 8)));
    this.bands[band] = (this.bands[band] ?? 0) + 1;
    this.sum += score;
    this.peak = Math.max(this.peak, score);
    this.count++;
  }
  get mean() {
    return this.count ? Math.round((100 * this.sum) / this.count / 4030) : null;
  }
}

export class LegacyTitleInsights {
  private difficulty = new Difficulty();
  private byEpisode = new Map<number, Difficulty>();
  private lexical = new Difficulty();
  private lexicalEpisodes = new Map<number, Difficulty>();
  private words = 0;
  private counts = new Uint32Array(20001);
  private rows = new Map<number, InsightRow>();
  private first = new Set<number>();
  private seen = new Set<number>();
  private sample: EpisodeSentenceInput[] = [];
  private rated = 0;
  private seed = 17;

  constructor(
    private known: ReadonlySet<number>,
    private ignored: ReadonlySet<number>,
    private ranks: ReadonlyMap<number, number> = new Map(),
  ) {}

  add(episode: number, ids: number[], score?: number) {
    let row = this.rows.get(episode);
    if (!row) {
      row = { episode, fresh: 0, repeated: 0, understood: 0, one: 0, more: 0, wpm: null };
      this.rows.set(episode, row);
      this.seen.clear();
    }
    if (score !== undefined) {
      const stats = this.byEpisode.get(episode) ?? new Difficulty();
      stats.add(score);
      this.byEpisode.set(episode, stats);
      this.difficulty.add(score);
    }
    // Older indexes have no difficulty field. Keep a separate estimate so the title never mixes scales.
    if (score === undefined && ids.length && this.ranks.size) {
      const tiers = [...new Set(ids)]
        .map((id) => Math.floor(4 * Math.log2(this.ranks.get(id) || 5000)))
        .sort((a, b) => b - a);
      const value = (tiers[0] ?? 0) * 64 + (tiers[1] ?? 0);
      const stats = this.lexicalEpisodes.get(episode) ?? new Difficulty();
      stats.add(value);
      this.lexicalEpisodes.set(episode, stats);
      this.lexical.add(value);
    }
    let count = 0;
    let missing = 0;
    for (const id of new Set(ids)) {
      const rank = this.ranks.get(id);
      this.words++;
      if (rank && rank < this.counts.length) this.counts[rank] = (this.counts[rank] ?? 0) + 1;
      if (!this.seen.has(id)) {
        this.seen.add(id);
        if (!this.first.has(id)) {
          this.first.add(id);
          row.fresh++;
        } else row.repeated++;
      }
      if (this.ignored.has(id)) continue;
      count++;
      if (!this.known.has(id)) missing++;
    }
    if (!count) return;
    if (!missing) row.understood++;
    else if (missing === 1) row.one++;
    else row.more++;
    // Deterministic reservoir across all episodes rather than just the first 10k sentences.
    this.rated++;
    let slot = this.rated - 1;
    if (slot >= MAX_PROJECTION_ROWS) {
      this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
      slot = Math.floor((this.seed / 4294967296) * this.rated);
    }
    if (slot < MAX_PROJECTION_ROWS) this.sample[slot] = { publicId: '', wordIds: ids };
  }

  result(speeds: Map<number, number>) {
    const { projection, totalRated } = computeEpisodeImpact(this.sample, this.known, this.ignored, {
      learnNextLimit: 0,
      maxSteps: Number.POSITIVE_INFINITY,
      projectionTargets: [75, 80, 85, 90, 95],
    });
    const coverage: { words: number; pct: number }[] = [];
    const goals: { target: number; words: number }[] = [];
    let covered = 0;
    const targets = [90, 95, 98];
    if (this.words)
      for (let i = 0; i < this.counts.length; i++) {
        covered += this.counts[i] ?? 0;
        const pct = (100 * covered) / this.words;
        if ([0, 500, 1000, 2000, 3000, 5000, 7500, 10000, 15000, 20000].includes(i)) coverage.push({ words: i, pct });
        while (targets[0] !== undefined && pct >= targets[0]) {
          goals.push({ target: targets[0], words: i });
          targets.shift();
        }
      }
    const lexical = this.difficulty.count === 0;
    const difficulty = lexical ? this.lexical : this.difficulty;
    return {
      coverage,
      goals,
      difficulty: { mean: difficulty.mean, bands: difficulty.bands, lexical },
      episodes: Array.from(this.rows.values(), (row) => {
        const stats = (lexical ? this.lexicalEpisodes : this.byEpisode).get(row.episode);
        return {
          ...row,
          wpm: speeds.get(row.episode) ?? null,
          difficulty: stats?.mean ?? null,
          peak: stats ? Math.round((100 * stats.peak) / 4030) : null,
        };
      }),
      sampleSize: totalRated,
      sampled: this.rated > totalRated,
      curve: projection.map(({ words, greedy, byFrequency }) => ({ words, readable: greedy, byFrequency })),
    };
  }
}

interface Minute {
  minute: number;
  counts: number[];
  clips: string[];
}
export function legacyAddMinute(
  minutes: Map<number, Minute>,
  ms: number,
  id: string,
  ids: number[],
  known: ReadonlySet<number>,
  ignored: ReadonlySet<number>,
) {
  const words = [...new Set(ids)].filter((w) => !ignored.has(w));
  if (!words.length || ms < 0) return;
  const minute = Math.floor(ms / 60000);
  const row = minutes.get(minute) ?? { minute, counts: [0, 0, 0], clips: [] as string[] };
  const level = Math.min(2, words.filter((w) => !known.has(w)).length);
  row.counts[level] = (row.counts[level] ?? 0) + 1;
  row.clips.push(id);
  minutes.set(minute, row);
}
