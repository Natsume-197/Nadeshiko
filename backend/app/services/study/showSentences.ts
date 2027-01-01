import type { DataSource } from 'typeorm';
import { logger } from '@config/log';
import { dictionaryStamp, frequencyKey } from '@app/services/media/storedFigures';
import { TitleFigureCache } from '@app/services/media/titleFigureCache';
import type { TitleCorpus } from '@app/services/media/titleInsights';
import { requestEpisodeFiguresRefresh } from '@app/workers/episodeFiguresQueue';
import type { Db } from './db';
import { sentencePacker, type Sentences } from './opening';
import { type KnownTraits, titleStudyWords, wordsAt, type SourceWords } from './sources';

/**
 * The words to study of each sentence of a title, which are the same for every reader, packed in one row of
 * `MediaStudySentences`. With it, what a reader understands of a title and which words open the most of it come from one
 * read of Postgres by its key, instead of every sentence of the title from Elasticsearch.
 *
 * It is filled and refreshed with the other stored figures of a title (`services/media/storedFigures.ts`): by `data:sync`,
 * by the `jobs` role after its sentences are indexed, and every night. A title without a row is read as before, and that
 * reading stores it.
 */

/** Bump when what is packed, or how, changes: every row is built again, and the ones of before are not read. */
const VERSION = 1;

export interface ShowSentences {
  /** When it was stored: another time means other sentences. */
  at: string;
  words: SourceWords;
  sentences: Sentences;
  /** The first sentence of each episode, and the one after its last. */
  episodes: ReadonlyMap<number, readonly [from: number, to: number]>;
}

/** Writes numbers of any size in as few bytes as each one needs. */
class Writer {
  private bytes = Buffer.allocUnsafe(1 << 16);
  private length = 0;

  number(value: number): void {
    if (this.length + 5 > this.bytes.length) this.bytes = Buffer.concat([this.bytes], this.bytes.length * 2);
    let rest = value;
    while (rest > 127) {
      this.bytes[this.length++] = (rest & 127) | 128;
      rest >>>= 7;
    }
    this.bytes[this.length++] = rest;
  }

  done(): Buffer {
    return Buffer.from(this.bytes.subarray(0, this.length));
  }
}

function reader(bytes: Buffer): () => number {
  let at = 0;
  return () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = bytes[at++];
      if (byte === undefined) throw new Error('The sentences of a title end too soon');
      value |= (byte & 127) << shift;
      if (byte < 128) return value;
    }
  };
}

const KANA = 1;

/** Its words are in study order, so the ones said most, which most sentences have, take one byte. */
export function encodeSentences(corpus: TitleCorpus, words: SourceWords): Buffer {
  const out = new Writer();
  out.number(VERSION);
  out.number(words.ids.length);
  for (const [place, id] of words.ids.entries()) {
    out.number(id);
    out.number(words.times[place] ?? 0);
    out.number((words.kana[place] ? KANA : 0) | ((words.kinds[place] ?? 0) << 1));
    out.number(words.ranks[place] ?? 0);
  }
  const pack = sentencePacker(words.ids);
  const { offsets, ids, sentenceEpisodes } = corpus;
  const said = new Map<number, Array<ArrayLike<number>>>();
  for (const [i, episode] of sentenceEpisodes.entries()) {
    const sentences = said.get(episode) ?? [];
    sentences.push(ids.subarray(offsets[i], offsets[i + 1]));
    said.set(episode, sentences);
  }
  const episodes = [...said].map(([index, sentences]) => ({
    number: corpus.episodes[index]?.episode ?? 0,
    ...pack(sentences),
  }));
  out.number(episodes.length);
  for (const { number, to } of episodes) {
    out.number(number);
    out.number(to);
  }
  out.number(episodes.reduce((sum, { places }) => sum + places.length, 0));
  for (const { offsets: starts, places, to } of episodes) {
    for (let s = 0; s < to; s++) {
      const [start, end] = [starts[s] ?? 0, starts[s + 1] ?? 0];
      out.number(end - start);
      for (let i = start; i < end; i++) out.number(places[i] ?? 0);
    }
  }
  return out.done();
}

export function decodeSentences(bytes: Buffer): Omit<ShowSentences, 'at'> {
  const next = reader(bytes);
  const version = next();
  if (version !== VERSION) throw new Error(`Sentences of a title in version ${version}, not ${VERSION}`);
  const count = next();
  const words: SourceWords = {
    ids: new Array<number>(count),
    times: new Uint32Array(count),
    kana: new Uint8Array(count),
    kinds: new Uint8Array(count),
    ranks: new Uint32Array(count),
  };
  for (let place = 0; place < count; place++) {
    words.ids[place] = next();
    words.times[place] = next();
    const traits = next();
    words.kana[place] = traits & KANA;
    words.kinds[place] = traits >> 1;
    words.ranks[place] = next();
  }
  const episodes = new Map<number, readonly [number, number]>();
  let to = 0;
  for (let left = next(); left > 0; left--) {
    const number = next();
    const from = to;
    to += next();
    episodes.set(number, [from, to]);
  }
  const places = new Uint32Array(next());
  const offsets = new Uint32Array(to + 1);
  let filled = 0;
  for (let s = 0; s < to; s++) {
    for (let left = next(); left > 0; left--) places[filled++] = next();
    offsets[s + 1] = filled;
  }
  return { words, sentences: { ids: words.ids, offsets, places, from: 0, to }, episodes };
}

/** The sentences of one episode, or of the whole title. */
export function sentencesOf({ sentences, episodes }: ShowSentences, episode: number | null): Sentences {
  if (episode === null) return sentences;
  const [from, to] = episodes.get(episode) ?? [0, 0];
  return { ...sentences, from, to };
}

/** The words of one episode, or of the whole title, the ones it says most first. */
export function wordsSaidIn(show: ShowSentences, episode: number | null): SourceWords {
  const { words } = show;
  if (episode === null) return words;
  const { offsets, places, from, to } = sentencesOf(show, episode);
  const times = new Uint32Array(words.ids.length);
  for (let i = offsets[from] ?? 0; i < (offsets[to] ?? 0); i++) {
    const place = places[i] ?? 0;
    times[place] = (times[place] ?? 0) + 1;
  }
  const rankAt = (place: number) => words.ranks[place] || Number.POSITIVE_INFINITY;
  const said = Array.from(times.keys()).filter((place) => (times[place] ?? 0) > 0);
  said.sort((a, b) => {
    const more = (times[b] ?? 0) - (times[a] ?? 0);
    if (more !== 0) return more;
    const [first, second] = [rankAt(a), rankAt(b)];
    return first === second ? (words.ids[a] ?? 0) - (words.ids[b] ?? 0) : first - second;
  });
  return wordsAt({ ...words, times }, said);
}

/** The same words by when each one comes up first. */
export function storyOf(show: ShowSentences, episode: number | null): Int32Array {
  const { ids, offsets, places, from, to } = sentencesOf(show, episode);
  const first = new Set(places.subarray(offsets[from] ?? 0, offsets[to] ?? 0));
  return Int32Array.from(first, (place) => ids[place] ?? 0);
}

async function currentKey(db: Db): Promise<string> {
  const [frequency, dictionary] = await Promise.all([frequencyKey(db), dictionaryStamp(db)]);
  return `v${VERSION}:${frequency}:${dictionary}`;
}

/** What a pass over many titles has looked up of their words, to look each one up once. Another dictionary or frequency
 * list begins anew. */
export interface WordsOfPass {
  key: string;
  known: KnownTraits;
}

/** Packs the sentences of a title and stores them. A title deleted meanwhile is skipped. */
export async function storeSentences(db: Db, mediaId: number, corpus: TitleCorpus, pass?: WordsOfPass): Promise<void> {
  const key = await currentKey(db);
  if (pass && pass.key !== key) {
    pass.key = key;
    pass.known.clear();
  }
  const data = encodeSentences(corpus, await titleStudyWords(db, corpus, pass?.known));
  await db.query(
    `INSERT INTO "MediaStudySentences" (media_id, data, figures_key, computed_at)
     SELECT $1, $2, $3, clock_timestamp() WHERE EXISTS (SELECT 1 FROM "Media" WHERE id = $1)
     ON CONFLICT (media_id) DO UPDATE
       SET data = excluded.data, figures_key = excluded.figures_key, computed_at = excluded.computed_at`,
    [mediaId, data, key],
  );
}

/** Titles without their sentences, or with the ones of another version, dictionary or frequency list. */
export async function pendingSentences(db: DataSource): Promise<number[]> {
  const rows: Array<{ id: number }> = await db.query(
    `SELECT m.id FROM "Media" m LEFT JOIN "MediaStudySentences" s ON s.media_id = m.id
      WHERE s.media_id IS NULL OR s.figures_key <> $1`,
    [await currentKey(db)],
  );
  return rows.map(({ id }) => id);
}

/** The ones read last, to answer the several questions of a request, and of the next ones, with one read. */
const held = new TitleFigureCache<ShowSentences>(
  32 * 1024 * 1024,
  24 * 60 * 60 * 1000,
  ({ words, sentences }) => 40 * words.ids.length + sentences.offsets.byteLength + sentences.places.byteLength,
);

/** The sentences of a title as they are stored now, or null when they are not yet, or cannot be read. */
export async function storedSentences(db: Db, mediaId: number): Promise<ShowSentences | null> {
  try {
    const [row]: Array<{ at: string; figures_key: string }> = await db.query(
      `SELECT computed_at::text AS at, figures_key FROM "MediaStudySentences" WHERE media_id = $1`,
      [mediaId],
    );
    if (!row?.figures_key.startsWith(`v${VERSION}:`)) return null;
    if (row.figures_key !== (await currentKey(db))) await requestEpisodeFiguresRefresh('stale', [mediaId]);
    return await held.get(mediaId, row.at, async () => {
      const [stored]: Array<{ data: Buffer }> = await db.query(
        `SELECT data FROM "MediaStudySentences" WHERE media_id = $1`,
        [mediaId],
      );
      if (!stored) throw new Error(`The sentences of title ${mediaId} are gone`);
      return { ...decodeSentences(stored.data), at: row.at };
    });
  } catch (error) {
    logger.warn({ err: error, mediaId }, 'Could not read the stored sentences of a title');
    return null;
  }
}
