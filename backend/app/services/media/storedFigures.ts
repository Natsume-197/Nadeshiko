import { createHash } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { logger } from '@config/log';
import { pendingSentences, storeSentences, type WordsOfPass } from '@app/services/study/showSentences';
import { countTitleKanji } from './countTitleKanji';
import { episodeWords, topWordIds, type EpisodeWords } from './episodePrep';
import { grammarCounts } from './grammarCounts';
import {
  episodeMinutes,
  forgetTitleFigures,
  loadEpisodeTimeline,
  loadTitleCorpus,
  titleInsights,
  type TitleCorpus,
} from './titleInsights';
import { titleWords, type TitleWords } from './titleWords';

/**
 * A title's figures that are the same for every visitor, stored in `MediaStoredFigures` so a visit reads them instead
 * of querying Elasticsearch. Like the episode figures (`episodeFigures.ts`):
 *
 * - `data:sync` fills the title-wide figures of titles that have none or out-of-date ones (`title_figures`);
 * - the `jobs` role rebuilds a title's rows after its sentences are indexed, and every title nightly;
 * - a visit that finds an out-of-date row serves it and asks for a rebuild; a visit that finds none builds it once
 *   and stores it. Per-episode rows only exist for episodes someone opened, so they are only ever built that way;
 * - a pass over many titles leaves the episode rows that would come out the same (`source_hash`).
 */

/** The figures stored per title (`part` is empty) or per episode (`part` names the episode, and the language). */
export interface StoredFigureKind<T> {
  kind: string;
  /** Bump when `build` changes what it answers, so every stored row is built again. */
  version: number;
  /** What else the figures are built from; a row built against another key is out of date. What a per-episode kind reads
   * of the sentences has to be in the hash of `loadTitleCorpus`, or a pass leaves its rows as they were. */
  inputs: (ds: DataSource) => Promise<string>;
  /** The figures, or null when there is nothing to show (no such episode, or an incomplete answer). `corpus` reads the
   * sentences of the title. */
  build: (ds: DataSource, mediaId: number, part: string, corpus: () => Promise<TitleCorpus>) => Promise<T | null>;
}

export interface GrammarFigures {
  sentences: number;
  counts: { slug: string; count: number }[];
  uniqueKanji: number;
}

/** Stamps of other datasets change rarely; a short memo keeps a visit to one query. */
const STAMP_TTL_MS = 5 * 60 * 1000;
const stamps = new Map<string, { at: number; value: string }>();

async function stamp(ds: Pick<DataSource, 'query'>, name: string, sql: string): Promise<string> {
  const memo = stamps.get(name);
  if (memo && Date.now() - memo.at < STAMP_TTL_MS) return memo.value;
  const [row]: Array<{ at: Date | null }> = await ds.query(sql);
  const value = row?.at ? String(new Date(row.at).getTime()) : 'none';
  stamps.set(name, { at: Date.now(), value });
  return value;
}

const grammarStamp = (ds: DataSource) =>
  stamp(ds, 'grammar', `SELECT built_at AS at FROM "DerivedData" WHERE name = 'grammar'`);
export const dictionaryStamp = (ds: Pick<DataSource, 'query'>) =>
  stamp(ds, 'dictionary', 'SELECT max(imported_at) AS at FROM dict.source');
export const frequencyKey = async (ds: Pick<DataSource, 'query'>) => (await topWordIds(ds)).key;

/** The reference reader of the anonymous figures: someone who knows the 1,000 most frequent words. */
async function referenceWords(ds: DataSource): Promise<Set<number>> {
  const rows: { word_id: number }[] = await ds.query('SELECT word_id FROM dict.frequency WHERE rank <= 1000');
  return new Set(rows.map((row) => Number(row.word_id)));
}

function episodeOf(part: string): number {
  const episode = Number(part.split(':')[0]);
  if (!Number.isInteger(episode) || episode < 0) throw new Error(`Not an episode part: ${part}`);
  return episode;
}

/** Grammar points per title and its distinct kanji: the title card and the Grammar tab. */
export const GRAMMAR_FIGURES: StoredFigureKind<GrammarFigures> = {
  kind: 'grammar',
  version: 1,
  inputs: grammarStamp,
  async build(ds, mediaId) {
    const counts = await grammarCounts(mediaId);
    if (!counts) return null;
    // Keep text on the server. Batch by episode to bound each string and deduplicate across episodes.
    const rows = await ds.query<{ text: string }[]>(
      `SELECT string_agg(content, '') AS text FROM "Segment"
        WHERE media_id = $1 AND status = 'ACTIVE' GROUP BY episode`,
      [mediaId],
    );
    return { ...counts, uniqueKanji: countTitleKanji(rows) };
  },
};

/** The title's vocabulary charts for the reference reader. */
export const REFERENCE_INSIGHTS: StoredFigureKind<Awaited<ReturnType<typeof titleInsights>>> = {
  kind: 'reference-insights',
  version: 1,
  inputs: frequencyKey,
  build: async (ds, mediaId, _part, corpus) => titleInsights(mediaId, await referenceWords(ds), new Set(), corpus),
};

/** The title's words, to know how much of it each reader understands (`catalogCoverage.ts`). */
export const TITLE_WORDS: StoredFigureKind<TitleWords> = {
  kind: 'title-words',
  version: 1,
  // Only from its sentences, and a title is rebuilt after they are indexed.
  inputs: async () => 'index',
  build: (_ds, mediaId) => titleWords(mediaId),
};

/** One episode's minute-by-minute chart for the reference reader (`part` is the episode). */
export const REFERENCE_MINUTES: StoredFigureKind<Awaited<ReturnType<typeof episodeMinutes>>> = {
  kind: 'reference-minutes',
  version: 1,
  inputs: frequencyKey,
  async build(ds, mediaId, part) {
    const episode = episodeOf(part);
    return episodeMinutes(mediaId, episode, await referenceWords(ds), new Set(), () =>
      loadEpisodeTimeline(mediaId, episode),
    );
  },
};

/** One episode's words for its preparation page (`part` is `<episode>:<locale>`). */
export const EPISODE_WORDS: StoredFigureKind<EpisodeWords> = {
  kind: 'episode-words',
  version: 1,
  inputs: async (ds) => `${await frequencyKey(ds)}:${await dictionaryStamp(ds)}`,
  build(ds, mediaId, part) {
    const locale = part.split(':')[1] === 'es' ? 'es' : 'en';
    return episodeWords(ds, mediaId, episodeOf(part), locale);
  },
};

export const episodePart = (episode: number) => `${episode}`;
export const episodeWordsPart = (episode: number, locale: 'en' | 'es') => `${episode}:${locale}`;

/** Built for every title, by `data:sync` and the nightly pass. */
const TITLE_KINDS: readonly StoredFigureKind<unknown>[] = [GRAMMAR_FIGURES, REFERENCE_INSIGHTS, TITLE_WORDS];
/** Built when an episode is first opened, then kept up to date with the title. */
const EPISODE_KINDS: readonly StoredFigureKind<unknown>[] = [REFERENCE_MINUTES, EPISODE_WORDS];

async function keyOf<T>(ds: DataSource, def: StoredFigureKind<T>): Promise<string> {
  return `v${def.version}:${await def.inputs(ds)}`;
}

export async function readStoredFigures<T>(
  ds: DataSource,
  def: StoredFigureKind<T>,
  mediaId: number,
  part = '',
): Promise<{ data: T; current: boolean } | null> {
  const [row]: Array<{ data: T; figures_key: string }> = await ds.query(
    'SELECT data, figures_key FROM "MediaStoredFigures" WHERE media_id = $1 AND kind = $2 AND part = $3',
    [mediaId, def.kind, part],
  );
  if (!row) return null;
  return { data: row.data, current: row.figures_key === (await keyOf(ds, def)) };
}

/** Build one row and store it; a row with nothing to show is removed. A title deleted meanwhile is skipped. `source` is
 * the hash of the sentences it is built from, read before it. */
export async function storeFigures<T>(
  ds: DataSource,
  def: StoredFigureKind<T>,
  mediaId: number,
  part = '',
  corpus: () => Promise<TitleCorpus> = () => loadTitleCorpus(mediaId),
  source: string | null = null,
): Promise<T | null> {
  const key = await keyOf(ds, def);
  const data = await def.build(ds, mediaId, part, corpus);
  if (data === null) {
    await ds.query('DELETE FROM "MediaStoredFigures" WHERE media_id = $1 AND kind = $2 AND part = $3', [
      mediaId,
      def.kind,
      part,
    ]);
    return null;
  }
  await ds.query(
    `INSERT INTO "MediaStoredFigures" (media_id, kind, part, data, figures_key, source_hash, computed_at)
     SELECT $1, $2, $3, $4::jsonb, $5, $6, now() WHERE EXISTS (SELECT 1 FROM "Media" WHERE id = $1)
     ON CONFLICT (media_id, kind, part) DO UPDATE
       SET data = excluded.data, figures_key = excluded.figures_key, source_hash = excluded.source_hash,
           computed_at = excluded.computed_at`,
    [mediaId, def.kind, part, JSON.stringify(data), key, source],
  );
  return data;
}

/**
 * Rebuild a title's stored figures: the title-wide ones, every episode row someone already opened, and its packed
 * sentences (`showSentences.ts`). In a `pass`, an episode row built from the same sentences, dictionary and frequency
 * list is left as it is (`kept`): from one night to the next nearly all are, and they are most of the work. All the
 * episodes of a title go together, because the words of one say in which others they are heard. A row that fails is
 * logged and left as it was; the count of failures is returned.
 */
export async function refreshStoredFigures(
  ds: DataSource,
  mediaId: number,
  pass?: WordsOfPass,
): Promise<{ failed: number; kept: number }> {
  const rows: Array<{ kind: string; part: string; figures_key: string; source_hash: string | null }> = await ds.query(
    'SELECT kind, part, figures_key, source_hash FROM "MediaStoredFigures" WHERE media_id = $1 AND part <> \'\'',
    [mediaId],
  );
  let failed = 0;
  let kept = 0;
  const store = async (def: StoredFigureKind<unknown>, part: string, source: string | null) => {
    try {
      await storeFigures(ds, def, mediaId, part, corpus, source);
    } catch (error) {
      failed++;
      logger.warn({ err: error, mediaId, kind: def.kind, part }, 'Could not refresh stored figures');
    }
  };
  // This process does not hear of what the web indexes: what it holds of the title may be from before.
  forgetTitleFigures(mediaId);
  // The sentences of a title are read once for all that is made of them.
  const hash = createHash('md5');
  let read: Promise<TitleCorpus> | undefined;
  const corpus = () => (read ??= loadTitleCorpus(mediaId, hash));
  for (const def of TITLE_KINDS) await store(def, '', null);
  const source = await corpus().then(
    () => hash.digest('hex'),
    () => null,
  );
  for (const row of rows) {
    const def = EPISODE_KINDS.find((candidate) => candidate.kind === row.kind);
    if (!def) continue;
    if (pass && source !== null && row.source_hash === source && row.figures_key === (await keyOf(ds, def))) kept++;
    else await store(def, row.part, source);
  }
  try {
    await storeSentences(ds, mediaId, await corpus(), pass);
  } catch (error) {
    failed++;
    logger.warn({ err: error, mediaId }, 'Could not store the sentences of a title');
  }
  return { failed, kept };
}

/** Titles missing a current title-wide row of any kind, or their packed sentences. */
export async function pendingStoredFigures(ds: DataSource): Promise<number[]> {
  const pending = new Set<number>(await pendingSentences(ds));
  for (const def of TITLE_KINDS) {
    const rows: Array<{ id: number }> = await ds.query(
      `SELECT m.id FROM "Media" m
       LEFT JOIN "MediaStoredFigures" f ON f.media_id = m.id AND f.kind = $1 AND f.part = ''
       WHERE f.media_id IS NULL OR f.figures_key <> $2`,
      [def.kind, await keyOf(ds, def)],
    );
    for (const row of rows) pending.add(Number(row.id));
  }
  return [...pending].sort((a, b) => a - b);
}

/** Pause between titles in a full pass, so it never holds Elasticsearch away from searches for long. */
const PASS_PAUSE_MS = 200;

/** Refresh every title, or only the pending ones, one at a time; returns the count of titles with a failed row. */
export async function refreshAllStoredFigures(
  ds: DataSource,
  { onlyPending = false, pauseMs = PASS_PAUSE_MS }: { onlyPending?: boolean; pauseMs?: number } = {},
): Promise<{ refreshed: number; failed: number; kept: number }> {
  const ids = onlyPending
    ? await pendingStoredFigures(ds)
    : ((await ds.query('SELECT id FROM "Media" ORDER BY id')) as Array<{ id: number }>).map((row) => Number(row.id));
  // The titles say mostly the same words: each one is looked up once in the dictionary, not once per title.
  const pass: WordsOfPass = { key: '', known: new Map() };
  let refreshed = 0;
  let failed = 0;
  let kept = 0;
  for (const [index, mediaId] of ids.entries()) {
    if (index > 0 && pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    const result = await refreshStoredFigures(ds, mediaId, pass);
    kept += result.kept;
    if (result.failed > 0) failed++;
    else refreshed++;
  }
  return { refreshed, failed, kept };
}

/**
 * What a visit answers: the stored row, with a rebuild asked for when it is out of date, or else the row built now
 * (inside `run`, which holds a search slot) and stored.
 */
export async function servedFigures<T>(
  ds: DataSource,
  def: StoredFigureKind<T>,
  mediaId: number,
  part: string,
  { onStale, run }: { onStale: (mediaId: number) => Promise<void>; run: <R>(fn: () => Promise<R>) => Promise<R> },
): Promise<T | null> {
  const stored = await readStoredFigures(ds, def, mediaId, part);
  if (stored) {
    if (!stored.current) await onStale(mediaId);
    return stored.data;
  }
  return run(() => storeFigures(ds, def, mediaId, part));
}
