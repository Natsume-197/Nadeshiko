import { KANA_PAIR_BASE } from '@brigadasos/nadeshiko-shared/studyKana';
import type { DataSource } from 'typeorm';
import { parseStudyCardKey, studyCardKey } from '@brigadasos/nadeshiko-shared/study';
import { CARDS_PER_PAGE, type ListedCard, MAX_LISTED_KEYS } from '@brigadasos/nadeshiko-shared/studyApi';
import { wordSummaries } from '@app/services/dictionary/vocabulary';
import type { CachedUserVocabulary } from '@app/services/vocabulary/types';
import {
  type CardDetail,
  type CardListing,
  type CardSearch,
  listCardKeys,
  listCards,
  searchSql,
  wordOfCard,
} from './browse';
import { resolveReadings } from './cards';
import { byDeck, loadDecks } from './decks';
import { loadGiving, wordsOfDeck } from './newWords';
import { completeCards, sceneReader, type StudyReader, newSlot, vocabularyOf } from './session';
import { loadStudySettings } from './settings';

/** The words that the sources of the reader's decks have still to give, in the order they will come, beside the cards they
 * have. */

/** Words looked at, first the next one. No list or show has as many. */
const MOST_COMING = 50_000;

/** Only the ones a search finds, those that are exactly it first. */
async function searched(db: DataSource, wordIds: readonly number[], search: CardSearch): Promise<number[]> {
  if (!search.q || wordIds.length === 0) return [...wordIds];
  const params: unknown[] = [wordIds];
  const { found, whole } = searchSql(search, (value) => `$${params.push(value)}`);
  const rows: Array<{ word_id: number }> = await db.query(
    `SELECT c.word_id, ${whole} AS whole FROM (
       SELECT word_id, at, 0 AS id, 0 AS kind, NULL::text AS meaning, NULL::text AS note,
              CASE WHEN word_id <= -${KANA_PAIR_BASE} THEN chr(12288 + (-word_id - ${KANA_PAIR_BASE}) / 512) || chr(12288 + (-word_id - ${KANA_PAIR_BASE}) / 2 % 256)
                   WHEN word_id < 0 THEN chr(-word_id/2) ELSE (SELECT f.text FROM dict.form f WHERE f.word_id = w.word_id AND f.active AND f.kana
                ORDER BY f.common DESC, f.idx LIMIT 1) END AS reading
         FROM unnest($1::int[]) WITH ORDINALITY AS w(word_id, at)) c
      WHERE ${found} ORDER BY whole DESC NULLS LAST, c.at`,
    params,
  );
  return rows.map((row) => row.word_id);
}

/** What the search looks at, and how the decks of the reader go. */
async function whatGives(db: DataSource, reader: StudyReader, vocabulary: CachedUserVocabulary, search: CardSearch) {
  const [settings, decks] = await Promise.all([loadStudySettings(db, reader.id), loadDecks(db, reader.id)]);
  const giving = await loadGiving(db, reader, vocabulary, settings);
  const isAskedFor = ({ id }: { id: number }) => search.source === null || search.source === id;
  return {
    giving: { ...giving, sources: new Map([...giving.sources].map(([id, all]) => [id, all.filter(isAskedFor)])) },
    decks: decks.filter(({ id }) => search.deck === null || search.deck === id),
    by: byDeck(settings, decks),
  };
}

async function comingWords(
  db: DataSource,
  reader: StudyReader,
  vocabulary: CachedUserVocabulary,
  search: CardSearch,
): Promise<Array<{ wordId: number; deckId: number | null; writing?: boolean }>> {
  const { giving, decks, by } = await whatGives(db, reader, vocabulary, search);
  const taken = new Set<number>();
  const deckOf = new Map<number, number>();
  const writing = new Set<number>();
  for (const { id } of decks) {
    const { newOrder } = by.settingsOf(id).options;
    for (const word of await wordsOfDeck(giving, id, newOrder, MOST_COMING, taken)) {
      deckOf.set(word.wordId, id);
      if (word.writing) writing.add(word.wordId);
    }
  }
  const found = await searched(db, [...deckOf.keys()], search);
  return found.map((wordId) => ({ wordId, deckId: deckOf.get(wordId) ?? null, writing: writing.has(wordId) }));
}

/** How many there are, whatever their order. */
async function countComing(
  db: DataSource,
  reader: StudyReader,
  vocabulary: CachedUserVocabulary,
  search: CardSearch,
): Promise<number> {
  const { giving, decks } = await whatGives(db, reader, vocabulary, search);
  const sources = decks.flatMap(({ id }) => giving.sources.get(id) ?? []);
  const open = new Set<number>();
  for (const source of sources) for (const wordId of await giving.openIn(source)) open.add(wordId);
  return (await searched(db, [...open], search)).length;
}

/** A page of the reader's cards, or of the words to come, and how many there are of each. */
export async function browseCards(
  db: DataSource,
  reader: StudyReader,
  listing: CardListing,
  page: number,
  locale: 'en' | 'es',
): ReturnType<typeof listCards> {
  const [listed, vocabulary] = await Promise.all([
    listCards(db, reader.id, listing, page, locale),
    vocabularyOf(db, reader),
  ]);
  if (listing.filter !== 'next') {
    listed.counts.next = await countComing(db, reader, vocabulary, listing);
    return listed;
  }
  const coming = await comingWords(db, reader, vocabulary, listing);
  const shown = coming.slice((page - 1) * CARDS_PER_PAGE, page * CARDS_PER_PAGE);
  const [readings, summaries] = await Promise.all([
    resolveReadings(db, shown),
    wordSummaries(
      db,
      shown.map(({ wordId }) => wordId).filter((id) => id > 0),
      locale,
    ),
  ]);
  const words = new Map(summaries.map((word) => [word.id, word]));
  return {
    ...listed,
    counts: { ...listed.counts, next: coming.length },
    total: coming.length,
    own: coming.filter(({ wordId, writing }) => wordId > 0 && !writing).length,
    cards: shown.flatMap(({ wordId, deckId, writing }, i): ListedCard[] => {
      const reading = readings[i];
      if (!reading) return [];
      return [
        {
          key: studyCardKey(wordId, reading, writing ? 'writing' : 'reading'),
          ...wordOfCard({ reading, meaning: null }, words.get(wordId)),
          deck: deckId,
          standing: 'next',
          slipping: false,
          lapses: 0,
          dueIn: null,
        },
      ];
    }),
  };
}

/** The keys of all that a list shows. */
export async function browseKeys(db: DataSource, reader: StudyReader, listing: CardListing): Promise<string[]> {
  if (listing.filter !== 'next') return listCardKeys(db, reader.id, listing);
  const vocabulary = await vocabularyOf(db, reader);
  const coming = (await comingWords(db, reader, vocabulary, listing))
    .filter(({ wordId, writing }) => wordId > 0 && !writing)
    .slice(0, MAX_LISTED_KEYS);
  const readings = await resolveReadings(db, coming);
  return coming.flatMap(({ wordId }, i) => (readings[i] ? [studyCardKey(wordId, readings[i])] : []));
}

/** The card that a word to come will have, or null when there is no such word. */
export async function comingCard(
  db: DataSource,
  reader: StudyReader,
  key: string,
  locale: 'en' | 'es',
): Promise<CardDetail | null> {
  const word = parseStudyCardKey(key);
  if (!word || word.kind === 'listening') return null;
  const [reading] = await resolveReadings(db, [word]);
  if (reading !== word.reading) return null;
  const [card] = await completeCards(db, [newSlot(key, word.wordId)], await sceneReader(db, reader), locale);
  if (!card) return null;
  return {
    card,
    standing: 'next',
    slipping: false,
    dueIn: null,
    addedAt: null,
    addedFrom: null,
    own: null,
    recall: null,
    memory: null,
    position: null,
    scenes: 0,
    reviews: [],
  };
}
