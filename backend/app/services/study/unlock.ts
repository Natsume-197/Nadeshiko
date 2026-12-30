import { logger } from '@config/log';
import { Cache, createCacheNamespace } from '@lib/cache';
import { computeEpisodeImpact, loadEpisodeSentenceProfiles } from '@app/services/media/episodeImpact';
import { titleCorpus, type TitleCorpus } from '@app/services/media/titleInsights';
import type { CachedUserVocabulary } from '@app/services/vocabulary/types';
import { isFree } from './cards';
import type { Db } from './db';
import { showWords, studiedElsewhere, type StudyShow, inFreePlace } from './sources';
import { textSentences } from './texts';
import { spokenWord } from './spokenWords';

/**
 * The words of a show in the order that opens the most sentences, for one reader. A sentence is understood when the
 * reader has every study word in it; particles and grammar do not count.
 */

export interface Unlocking {
  /** Sentences with a word to study in them. */
  total: number;
  /** The ones the reader understands now. */
  understood: number;
  /** Every word they miss, the one to learn first at the front: the one that opens the most, or as it was asked. */
  words: Int32Array;
  /** Sentences understood after each of them. */
  after: Int32Array;
}

const UNLOCKINGS = createCacheNamespace('studyUnlockings', 300);
/** The figures of an episode are kept as long as this. */
const KEEP_MS = 10 * 60_000;
/** How long the first card of a session can wait for them. */
const PATIENCE_MS = 150;

/** Words that count as understood: known, ignored, being learned here or elsewhere, and the ones the reader paused or
 * took out of a deck. A saved word that waits for its first review does not. */
export async function understoodWords(
  db: Db,
  userId: number,
  vocabulary: Pick<CachedUserVocabulary, 'knownSet' | 'ignoredSet'>,
): Promise<Set<number>> {
  const [cards, { words: elsewhere }] = await Promise.all([
    db.query(
      `SELECT DISTINCT word_id FROM "StudyCard" c
        WHERE user_id = $1 AND NOT ${isFree()} AND (state <> 0 OR suspended_at IS NOT NULL OR removed_at IS NOT NULL)`,
      [userId],
    ) as Promise<Array<{ word_id: number }>>,
    studiedElsewhere(db, userId),
  ]);
  const words = new Set([...vocabulary.knownSet, ...vocabulary.ignoredSet, ...elsewhere].map(spokenWord));
  for (const { word_id } of cards) words.add(word_id);
  return words;
}

/** The same, looked up the first time somebody asks. */
export function whatTheyUnderstand(...reader: Parameters<typeof understoodWords>): () => Promise<Set<number>> {
  let words: Promise<Set<number>> | undefined;
  return () => (words ??= understoodWords(...reader));
}

function* sentencesIn({ offsets, ids, sentenceEpisodes }: TitleCorpus): Generator<Int32Array> {
  for (let i = 0; i < sentenceEpisodes.length; i++) yield ids.subarray(offsets[i], offsets[i + 1]);
}

async function loadSentences(db: Db, show: StudyShow): Promise<Iterable<ArrayLike<number>>> {
  if ('textId' in show) return textSentences(db, show.textId);
  const { mediaId, episode } = show;
  return inFreePlace(async () => {
    if (episode === null) return [...sentencesIn(await titleCorpus(mediaId))];
    return (await loadEpisodeSentenceProfiles(mediaId, episode)).map((sentence) => sentence.wordIds);
  });
}

const nameOf = (show: StudyShow): string =>
  'textId' in show ? `text${show.textId}` : `${show.mediaId}.${show.episode ?? 'all'}`;

/** Tells two sets of words apart well enough for a cache of minutes. */
function fingerprint(words: ReadonlySet<number>): string {
  let sum = 0;
  let mix = 0;
  for (const id of words) {
    sum += id;
    mix ^= Math.imul(id, 0x9e3779b1);
  }
  return `${words.size}.${sum}.${mix}`;
}

/** What each of these words opens when they are learned one after another. */
function inThisOrder(
  sentences: ReadonlyArray<{ wordIds: readonly number[] }>,
  understood: ReadonlySet<number>,
  order: readonly number[],
  closed: number,
): Unlocking {
  const words = Int32Array.from(order.filter((id) => !understood.has(id)));
  const places = new Map(Array.from(words, (id, i) => [id, i]));
  const after = new Int32Array(words.length);
  let total = closed;
  let now = 0;
  for (const { wordIds } of sentences) {
    if (wordIds.length === 0) continue;
    total += 1;
    // It opens with the last of its words.
    const last = Math.max(-1, ...wordIds.map((id) => (understood.has(id) ? -1 : (places.get(id) ?? words.length))));
    if (last === -1) now += 1;
    else if (last < words.length) after[last] = (after[last] ?? 0) + 1;
  }
  let open = now;
  for (const [i, count] of after.entries()) {
    open += count;
    after[i] = open;
  }
  return { total, understood: now, words, after };
}

/**
 * The order for these shows together. With `only`, no other word will be learned: a sentence that needs one stays
 * closed. With `said`, its words go in that order instead. Null when their sentences cannot be read now: the usual
 * order will do.
 */
export async function unlockOrder(
  db: Db,
  userId: number,
  understood: ReadonlySet<number>,
  shows: readonly StudyShow[],
  only?: { key: string; ids: ReadonlySet<number> },
  said?: readonly number[],
): Promise<Unlocking | null> {
  const names = shows.map(nameOf).join('+');
  const key = [userId, names, only?.key ?? '', said ? 'said' : '', fingerprint(understood)].join(':');
  try {
    return await Cache.getOrCompute(UNLOCKINGS, key, KEEP_MS, async () => {
      const read = await Promise.all(
        shows.map(async (show) => ({
          study: new Set((await showWords(db, show)).ids),
          sentences: await loadSentences(db, show),
        })),
      );
      const sentences: Array<{ publicId: string; wordIds: number[] }> = [];
      let closed = 0;
      for (const show of read) {
        for (const ids of show.sentences) {
          const wordIds = Array.from(ids, spokenWord).filter((id) => show.study.has(id));
          if (!only || wordIds.every((id) => understood.has(id) || only.ids.has(id))) {
            sentences.push({ publicId: '', wordIds });
          } else closed += 1;
        }
      }
      if (said) return inThisOrder(sentences, understood, said, closed);
      const all = { maxSteps: Number.POSITIVE_INFINITY, learnNextLimit: Number.POSITIVE_INFINITY };
      const { totalRated, readable, learnNext } = computeEpisodeImpact(sentences, understood, new Set(), all);
      return {
        total: totalRated + closed,
        understood: readable,
        words: Int32Array.from(learnNext, (step) => step.wordId),
        after: Int32Array.from(learnNext, (step) => step.readableAfter),
      };
    });
  } catch (error) {
    logger.warn({ err: error, shows: names }, 'Could not work out which words open the most sentences');
    return null;
  }
}

/** An order for a card that somebody is waiting for: null when it takes long. The next time it is ready. */
export async function soon(order: Promise<Unlocking | null>): Promise<Unlocking | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(resolve, PATIENCE_MS, null);
  });
  try {
    return await Promise.race([order, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** How many of its words it takes to understand this share of the sentences. */
export function wordsForShare({ total, understood, after }: Unlocking, share: number): number {
  const goal = (share * total) / 100;
  if (understood >= goal) return 0;
  const step = after.findIndex((count) => count >= goal);
  return step === -1 ? after.length : step + 1;
}

/** The share of sentences understood after `words` more, rounded down: 80 means it is there. */
export function shareAfter({ total, understood, after }: Unlocking, words = 0): number {
  if (total === 0) return 100;
  const count = words === 0 ? understood : (after[Math.min(words, after.length) - 1] ?? understood);
  return Math.floor((100 * count) / total);
}
