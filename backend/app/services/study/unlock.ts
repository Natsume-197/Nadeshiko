import { logger } from '@config/log';
import { Cache, createCacheNamespace } from '@lib/cache';
import { loadEpisodeSentenceProfiles } from '@app/services/media/episodeImpact';
import { titleCorpus, type TitleCorpus } from '@app/services/media/titleInsights';
import type { CachedUserVocabulary } from '@app/services/vocabulary/types';
import { isFree } from './cards';
import type { Db } from './db';
import { inThisOrder, mostOpeningOrder, sentencePacker, type Sentences, type Unlocking } from './opening';
import { sentencesOf, type ShowSentences, storedSentences, storeSentences } from './showSentences';
import { showWords, studiedElsewhere, type StudyShow, inFreePlace } from './sources';
import { textSentences } from './texts';
import { spokenWord } from './spokenWords';

/**
 * The words of a show in the order that opens the most sentences, for one reader. A sentence is understood when the
 * reader has every study word in it; particles and grammar do not count.
 */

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

/** The sentences of a show: as they are stored, or read one by one. Reading a whole title stores it. */
async function loadSentences(db: Db, show: StudyShow, stored: ShowSentences | null): Promise<Sentences> {
  if (stored && 'mediaId' in show) return sentencesOf(stored, show.episode);
  const pack = sentencePacker((await showWords(db, show)).ids);
  if ('textId' in show) return pack(await textSentences(db, show.textId));
  const { mediaId, episode } = show;
  return inFreePlace(async () => {
    if (episode !== null) {
      return pack((await loadEpisodeSentenceProfiles(mediaId, episode)).map((sentence) => sentence.wordIds));
    }
    const corpus = await titleCorpus(mediaId);
    await storeSentences(db, mediaId, corpus).catch((error: unknown) =>
      logger.warn({ err: error, mediaId }, 'Could not store the sentences of a title'),
    );
    return pack(sentencesIn(corpus));
  });
}

function* sentencesIn({ offsets, ids, sentenceEpisodes }: TitleCorpus): Generator<Int32Array> {
  for (let i = 0; i < sentenceEpisodes.length; i++) yield ids.subarray(offsets[i], offsets[i + 1]);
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

/**
 * The order for a show. With `only`, no other word will be learned: a sentence that needs one stays closed. With `said`,
 * its words go in that order instead. Null when its sentences cannot be read now: the usual order will do.
 */
export async function unlockOrder(
  db: Db,
  userId: number,
  understood: ReadonlySet<number>,
  show: StudyShow,
  only?: { key: string; ids: ReadonlySet<number> },
  said?: readonly number[],
): Promise<Unlocking | null> {
  const stored = 'mediaId' in show ? await storedSentences(db, show.mediaId) : null;
  const name = nameOf(show);
  const key = [userId, name, stored?.at ?? '', only?.key ?? '', said ? 'said' : '', fingerprint(understood)].join(':');
  try {
    return await Cache.getOrCompute(UNLOCKINGS, key, KEEP_MS, async () => {
      const sentences = await loadSentences(db, show, stored);
      return said
        ? inThisOrder(sentences, understood, said, only?.ids)
        : mostOpeningOrder(sentences, understood, only?.ids);
    });
  } catch (error) {
    logger.warn({ err: error, show: name }, 'Could not work out which words open the most sentences');
    return null;
  }
}

/** What somebody is waiting for, `patience` ms at most: null when it takes longer. The next time it is ready. */
export async function soon<T>(order: Promise<T | null>, patience = PATIENCE_MS): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(resolve, patience, null);
  });
  try {
    return await Promise.race([order, late]);
  } finally {
    clearTimeout(timer);
  }
}
