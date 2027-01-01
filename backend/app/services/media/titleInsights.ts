import type { Hash } from 'node:crypto';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { AppDataSource } from '@config/database';
import { computeEpisodeImpact, type EpisodeSentenceInput } from './episodeImpact';
import { TitleFigureCache } from './titleFigureCache';

// Only the greedy projection needs to retain sentences. Keep the full title for all episode figures.
const MAX_PROJECTION_ROWS = 10000;

// Every ES write reaches the index through the sync worker in this process, which forgets the title it touched. The
// TTL only bounds staleness after an out-of-process reindex, as for the search stats.
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const titleCache = new TitleFigureCache<TitleCorpus>(64 * 1024 * 1024, CACHE_TTL_MS, (corpus) => corpus.bytes);
const timelineCache = new TitleFigureCache<EpisodeTimeline>(16 * 1024 * 1024, CACHE_TTL_MS, (t) => t.bytes);

export interface InsightRow {
  episode: number;
  fresh: number;
  repeated: number;
  understood: number;
  one: number;
  more: number;
  wpm: number | null;
}

interface CorpusEpisode {
  episode: number;
  fresh: number;
  repeated: number;
  wpm: number | null;
  difficulty: number | null;
  peak: number | null;
}

/** The figures of a title that are the same for every reader, plus its sentences' distinct word ids. */
export interface TitleCorpus {
  coverage: { words: number; pct: number }[];
  goals: { target: number; words: number }[];
  difficulty: { mean: number | null; bands: number[]; lexical: boolean };
  episodes: CorpusEpisode[];
  /** Index into `episodes` of each sentence with any word ids. */
  sentenceEpisodes: Uint32Array;
  /** Sentence `i` owns `ids[offsets[i]..offsets[i + 1]]`, distinct and in first-occurrence order. */
  offsets: Uint32Array;
  ids: Int32Array;
  /** Over every sentence, with or without word ids: the title's volume figures, the same for every reader. */
  volume: {
    sentences: number;
    characterSum: number;
    characterSentences: number;
    difficultySum: number;
    difficultySentences: number;
  };
  bytes: number;
}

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

export class TitleCorpusBuilder {
  private difficulty = new Difficulty();
  private byEpisode = new Map<number, Difficulty>();
  private lexical = new Difficulty();
  private lexicalEpisodes = new Map<number, Difficulty>();
  private words = 0;
  private counts = new Uint32Array(20001);
  private rows = new Map<number, { index: number; episode: number; fresh: number; repeated: number }>();
  private first = new Set<number>();
  private seen = new Set<number>();
  private sentenceEpisodes: number[] = [];
  private offsets: number[] = [0];
  private ids: number[] = [];
  private volume = { sentences: 0, characterSum: 0, characterSentences: 0, difficultySum: 0, difficultySentences: 0 };

  constructor(private ranks: ReadonlyMap<number, number> = new Map()) {}

  add(episode: number, ids: number[], score?: number, characters?: number) {
    this.volume.sentences++;
    if (characters !== undefined) {
      this.volume.characterSum += characters;
      this.volume.characterSentences++;
    }
    if (score !== undefined) {
      this.volume.difficultySum += score;
      this.volume.difficultySentences++;
    }
    let row = this.rows.get(episode);
    if (!row) {
      row = { index: this.rows.size, episode, fresh: 0, repeated: 0 };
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
    if (!ids.length) return;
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
      this.ids.push(id);
    }
    this.sentenceEpisodes.push(row.index);
    this.offsets.push(this.ids.length);
  }

  build(speeds: Map<number, number>): TitleCorpus {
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
    const episodes = Array.from(this.rows.values(), ({ episode, fresh, repeated }) => {
      const stats = (lexical ? this.lexicalEpisodes : this.byEpisode).get(episode);
      return {
        episode,
        fresh,
        repeated,
        wpm: speeds.get(episode) ?? null,
        difficulty: stats?.mean ?? null,
        peak: stats ? Math.round((100 * stats.peak) / 4030) : null,
      };
    });
    const sentenceEpisodes = Uint32Array.from(this.sentenceEpisodes);
    const offsets = Uint32Array.from(this.offsets);
    const ids = Int32Array.from(this.ids);
    return {
      coverage,
      goals,
      difficulty: { mean: difficulty.mean, bands: difficulty.bands, lexical },
      episodes,
      sentenceEpisodes,
      offsets,
      ids,
      volume: { ...this.volume },
      bytes: sentenceEpisodes.byteLength + offsets.byteLength + ids.byteLength + 200 * (episodes.length + 20),
    };
  }
}

/** One reader's figures: the counts per episode and the projection sample are the only parts that use their
 * vocabulary. */
export function readerInsights(corpus: TitleCorpus, known: ReadonlySet<number>, ignored: ReadonlySet<number>) {
  const { sentenceEpisodes, offsets, ids } = corpus;
  const understood = new Uint32Array(corpus.episodes.length);
  const one = new Uint32Array(corpus.episodes.length);
  const more = new Uint32Array(corpus.episodes.length);
  const sample: EpisodeSentenceInput[] = [];
  let rated = 0;
  let seed = 17;
  for (let s = 0; s < sentenceEpisodes.length; s++) {
    const from = offsets[s] ?? 0;
    const to = offsets[s + 1] ?? from;
    let count = 0;
    let missing = 0;
    for (let i = from; i < to; i++) {
      const id = ids[i] ?? 0;
      if (ignored.has(id)) continue;
      count++;
      if (!known.has(id)) missing++;
    }
    if (!count) continue;
    const episode = sentenceEpisodes[s] ?? 0;
    const tally = !missing ? understood : missing === 1 ? one : more;
    tally[episode] = (tally[episode] ?? 0) + 1;
    // Deterministic reservoir across all episodes rather than just the first 10k sentences.
    rated++;
    let slot = rated - 1;
    if (slot >= MAX_PROJECTION_ROWS) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      slot = Math.floor((seed / 4294967296) * rated);
    }
    if (slot < MAX_PROJECTION_ROWS) sample[slot] = { publicId: '', wordIds: ids.subarray(from, to) };
  }
  const { projection, totalRated } = computeEpisodeImpact(sample, known, ignored, {
    learnNextLimit: 0,
    maxSteps: Number.POSITIVE_INFINITY,
    projectionTargets: [75, 80, 85, 90, 95],
  });
  return {
    coverage: corpus.coverage,
    goals: corpus.goals,
    difficulty: corpus.difficulty,
    episodes: corpus.episodes.map((row, i): InsightRow & { difficulty: number | null; peak: number | null } => ({
      episode: row.episode,
      fresh: row.fresh,
      repeated: row.repeated,
      understood: understood[i] ?? 0,
      one: one[i] ?? 0,
      more: more[i] ?? 0,
      wpm: row.wpm,
      difficulty: row.difficulty,
      peak: row.peak,
    })),
    sampleSize: totalRated,
    sampled: rated > totalRated,
    curve: projection.map(({ words, greedy, byFrequency }) => ({ words, readable: greedy, byFrequency })),
  };
}

/** What `loadTitleCorpus` reads of a sentence, and what it adds for a `hash`. */
const CORPUS_FIELDS = ['episode', 'wordIds', 'difficulty', 'characterCount'];
const HASHED_FIELDS = ['episode', 'publicId', 'startTimeMs', 'endTimeMs', 'characterCount', 'contentRating', 'wordIds'];

/**
 * A title's sentences, read from the index. With a `hash`, everything that an episode's stored figures are built from
 * goes into it too: two readings of a title with the same hash make the same figures (`storedFigures.ts`).
 */
export async function loadTitleCorpus(mediaId: number, hash?: Hash): Promise<TitleCorpus> {
  const ranks: { word_id: number; rank: number }[] = await AppDataSource.query(
    'SELECT word_id, rank FROM dict.frequency WHERE rank <= 20000',
  );
  const title = new TitleCorpusBuilder(new Map(ranks.map((r) => [Number(r.word_id), Number(r.rank)])));
  // Sorting puts each episode in one contiguous run, including across scroll boundaries.
  const pages = client.helpers.scrollSearch({
    index: INDEX_NAME,
    size: 2000,
    scroll: '30s',
    _source: false,
    docvalue_fields: hash ? [...new Set([...CORPUS_FIELDS, ...HASHED_FIELDS])] : CORPUS_FIELDS,
    sort: [{ episode: 'asc' }, { startTimeMs: 'asc' }, { publicId: 'asc' }],
    query: {
      bool: {
        filter: [{ term: { mediaId } }, { term: { status: 'ACTIVE' } }],
        must_not: [{ term: { recurringRepeat: true } }],
      },
    },
  });
  for await (const page of pages) {
    if (page.body.timed_out || page.body._shards.failed) {
      await page.clear();
      throw new Error('Incomplete episode figures');
    }
    for (const hit of page.body.hits.hits) {
      const fields = hit.fields as {
        episode: number[];
        wordIds?: number[];
        difficulty?: number[];
        characterCount?: number[];
      };
      title.add(Number(fields.episode[0]), fields.wordIds ?? [], fields.difficulty?.[0], fields.characterCount?.[0]);
      hash?.update(`${JSON.stringify(HASHED_FIELDS.map((field) => hit.fields?.[field] ?? null))}\n`);
    }
  }
  // Unlike indexed vocabulary ids, spoken tokens include repetitions. Exclude unparsed lines from both sums. OFFSET 0
  // keeps the tokens of a sentence from being read again for each sum.
  const speeds: { episode: number; wpm: number | null; parsed: number; spoken: number }[] = await AppDataSource.query(
    `SELECT episode, count(words)::int AS parsed, coalesce(sum(words), 0)::int AS spoken,
            round(60000.0 * sum(words) FILTER (WHERE lasts > 0)
                  / sum(lasts) FILTER (WHERE lasts > 0 AND words IS NOT NULL))::int AS wpm
       FROM (SELECT episode, end_time_ms - start_time_ms AS lasts,
                    jsonb_array_length(jsonb_path_query_array(tokens, '$[*] ? (@.kind != "symbol")')) AS words
               FROM "Segment" WHERE media_id = $1 AND status = 'ACTIVE' AND NOT recurring_repeat OFFSET 0) said
      GROUP BY episode ORDER BY episode`,
    [mediaId],
  );
  hash?.update(JSON.stringify(speeds.map(({ episode, parsed, spoken }) => [episode, parsed, spoken])));
  return title.build(new Map(speeds.flatMap(({ episode, wpm }) => (wpm === null ? [] : [[episode, wpm] as const]))));
}

/** A title's figures that are the same for every reader, from the per-process cache; `load` builds them on a miss,
 * and concurrent misses share it. */
export function titleCorpus(mediaId: number, load: () => Promise<TitleCorpus> = () => loadTitleCorpus(mediaId)) {
  return titleCache.get(mediaId, 'title', load);
}

/** A title's figures for one reader. `load` builds the shared part on a miss, and concurrent misses share it. */
export async function titleInsights(
  mediaId: number,
  known: ReadonlySet<number>,
  ignored: ReadonlySet<number>,
  load: () => Promise<TitleCorpus> = () => loadTitleCorpus(mediaId),
) {
  return readerInsights(await titleCorpus(mediaId, load), known, ignored);
}

/** One episode's sentences that have word ids, from its start, in time order. */
export interface EpisodeTimeline {
  minutes: Int32Array;
  clips: string[];
  /** Sentence `i` owns `ids[offsets[i]..offsets[i + 1]]`, distinct and in first-occurrence order. */
  offsets: Uint32Array;
  ids: Int32Array;
  bytes: number;
}

export class EpisodeTimelineBuilder {
  private minutes: number[] = [];
  private clips: string[] = [];
  private offsets: number[] = [0];
  private ids: number[] = [];
  private clipBytes = 0;

  add(ms: number, id: string, ids: number[]) {
    if (!ids.length || ms < 0) return;
    for (const word of new Set(ids)) this.ids.push(word);
    this.minutes.push(Math.floor(ms / 60000));
    this.clips.push(id);
    this.clipBytes += 2 * id.length + 40;
    this.offsets.push(this.ids.length);
  }

  build(): EpisodeTimeline {
    const minutes = Int32Array.from(this.minutes);
    const offsets = Uint32Array.from(this.offsets);
    const ids = Int32Array.from(this.ids);
    return {
      minutes,
      clips: this.clips,
      offsets,
      ids,
      bytes: minutes.byteLength + offsets.byteLength + ids.byteLength + this.clipBytes + 200,
    };
  }
}

interface Minute {
  minute: number;
  counts: number[];
  clips: string[];
}

export function readerTimeline(timeline: EpisodeTimeline, known: ReadonlySet<number>, ignored: ReadonlySet<number>) {
  const minutes = new Map<number, Minute>();
  const { offsets, ids } = timeline;
  for (let s = 0; s < timeline.clips.length; s++) {
    let words = 0;
    let unknown = 0;
    for (let i = offsets[s] ?? 0; i < (offsets[s + 1] ?? 0); i++) {
      const id = ids[i] ?? 0;
      if (ignored.has(id)) continue;
      words++;
      if (!known.has(id)) unknown++;
    }
    if (!words) continue;
    const minute = timeline.minutes[s] ?? 0;
    const row = minutes.get(minute) ?? { minute, counts: [0, 0, 0], clips: [] as string[] };
    const level = Math.min(2, unknown);
    row.counts[level] = (row.counts[level] ?? 0) + 1;
    row.clips.push(timeline.clips[s] ?? '');
    minutes.set(minute, row);
  }
  return { minutes: [...minutes.values()] };
}

export async function loadEpisodeTimeline(mediaId: number, episode: number): Promise<EpisodeTimeline> {
  const timeline = new EpisodeTimelineBuilder();
  const pages = client.helpers.scrollSearch({
    index: INDEX_NAME,
    size: 2000,
    scroll: '30s',
    _source: false,
    docvalue_fields: ['startTimeMs', 'publicId', 'wordIds'],
    sort: [{ startTimeMs: 'asc' }, { publicId: 'asc' }],
    query: {
      bool: {
        filter: [{ term: { mediaId } }, { term: { episode } }, { term: { status: 'ACTIVE' } }],
        must_not: [{ term: { recurringRepeat: true } }],
      },
    },
  });
  for await (const page of pages) {
    if (page.body.timed_out || page.body._shards.failed) {
      await page.clear();
      throw new Error('Incomplete episode timeline');
    }
    for (const hit of page.body.hits.hits) {
      const f = hit.fields as { startTimeMs: [number]; publicId: [string]; wordIds?: number[] };
      timeline.add(f.startTimeMs[0], f.publicId[0], f.wordIds ?? []);
    }
  }
  return timeline.build();
}

/** One episode's sentences in time order, from the per-process cache. */
export const episodeTimeline = (
  mediaId: number,
  episode: number,
  load: () => Promise<EpisodeTimeline> = () => loadEpisodeTimeline(mediaId, episode),
) => timelineCache.get(mediaId, `episode:${episode}`, load);

/** One episode's minute-by-minute figures for one reader, sharing the episode's sentences across readers. */
export async function episodeMinutes(
  mediaId: number,
  episode: number,
  known: ReadonlySet<number>,
  ignored: ReadonlySet<number>,
  load: () => Promise<EpisodeTimeline> = () => loadEpisodeTimeline(mediaId, episode),
) {
  return readerTimeline(await episodeTimeline(mediaId, episode, load), known, ignored);
}

/**
 * A reader's answers, serialized, keyed by reader, vocabulary revision, title and part. Saving a word bumps the
 * reader's revision, so their next visit misses here and is counted again from the title's shared part in memory; the
 * old answer is never served again and ages out. Bounded by bytes; dropped with the title's shared part.
 */
const PERSONAL_BUDGET_BYTES = 32 * 1024 * 1024;
const PERSONAL_TTL_MS = 30 * 60 * 1000;
const personalCache = new Map<string, { mediaId: number; body: string; expiresAt: number }>();
let personalBytes = 0;

function dropPersonal(key: string): void {
  const entry = personalCache.get(key);
  if (!entry) return;
  personalCache.delete(key);
  personalBytes -= entry.body.length;
}

export async function personalFigures(
  who: { userId: number; revision: number; mediaId: number; episode?: number },
  compute: () => Promise<unknown>,
): Promise<string> {
  const key = `${who.userId}:${who.revision}:${who.mediaId}:${who.episode ?? 'title'}`;
  const hit = personalCache.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    personalCache.delete(key);
    personalCache.set(key, hit);
    return hit.body;
  }
  dropPersonal(key);
  const body = JSON.stringify(await compute());
  if (body.length <= PERSONAL_BUDGET_BYTES / 8) {
    personalCache.set(key, { mediaId: who.mediaId, body, expiresAt: Date.now() + PERSONAL_TTL_MS });
    personalBytes += body.length;
    for (const oldest of personalCache.keys()) {
      if (personalBytes <= PERSONAL_BUDGET_BYTES) break;
      dropPersonal(oldest);
    }
  }
  return body;
}

/** Drop the cached figures of one title after its sentences changed in the index, or of every title. */
export function forgetTitleFigures(mediaId?: number): void {
  titleCache.invalidate(mediaId);
  timelineCache.invalidate(mediaId);
  for (const [key, entry] of personalCache) if (mediaId === undefined || entry.mediaId === mediaId) dropPersonal(key);
}
