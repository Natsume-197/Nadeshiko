import type { ImportedCard, ImportedReview, ImportSource, ImportStart } from '@brigadasos/nadeshiko-shared/studyImport';
import { studyDayOf, studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import {
  buildCompactWordAttributionLookup,
  type WordAttributionLookup,
} from '@app/services/search/segmentDocument/wordAttribution';
import { addImportCards, beginApply, beginCheck, startImport } from '@app/services/study/import/batches';
import { applyImport, checkImport } from '@app/services/study/import/bring';
import { loadStudySettings } from '@app/services/study/settings';
import { DAY, MINUTE } from '../../../helpers/studyFixtures';
import { TestDataSource } from '../../../helpers/setup';

/** Files of other apps, and what the site does with them. */

export interface Word {
  id: number;
  text: string;
  kana: string;
}

const KANA = [...'あいうえおかきくけこさしすせそたちつてとなにぬねの'];
const KANJI = [...'山川田木林森空海花草石火水土金日月星雨雪'];

/** Dictionary words that nothing else looks like. */
export const manyWords = (count: number): Word[] =>
  Array.from({ length: count }, (_, i) => ({
    id: 4_000_000 + i,
    text: `${KANJI[i % 20]}${KANJI[Math.floor(i / 20) % 20]}${KANJI[Math.floor(i / 400) % 20]}`,
    kana: `${KANA[i % 25]}${KANA[Math.floor(i / 25) % 25]}${KANA[Math.floor(i / 625) % 25]}ん`,
  }));

export async function storeWords(words: readonly Word[]): Promise<void> {
  const ids = words.map((word) => word.id);
  await TestDataSource.query(
    `INSERT INTO dict.word (id, source, common) SELECT id, 'jmdict', true FROM unnest($1::int[]) AS id`,
    [ids],
  );
  await TestDataSource.query(
    `INSERT INTO dict.form (word_id, idx, text, kana, common)
     SELECT id, idx, text, idx = 1, true
       FROM unnest($1::int[], $2::text[], $3::text[]) AS w(id, written, spoken),
            LATERAL (VALUES (0, w.written), (1, w.spoken)) AS f(idx, text)`,
    [ids, words.map((word) => word.text), words.map((word) => word.kana)],
  );
  await TestDataSource.query(
    `INSERT INTO dict.sense (word_id, idx, lang, pos, glosses)
     SELECT id, 0, 'eng', '{n}', '[{"text": "word"}]' FROM unnest($1::int[]) AS id`,
    [ids],
  );
}

/** What the API keeps of the dictionary in memory, for these words. */
export const lookupOf = (words: ReadonlyArray<Word & { perMillion?: number }>): WordAttributionLookup =>
  buildCompactWordAttributionLookup(
    words.map(({ id, perMillion = 10 }) => ({ id, common: true, jlpt: null, per_million: perMillion })),
    words.flatMap(({ id, text, kana }) => [
      { word_id: id, text, kana: false, common: true, tags: [], active: true },
      { word_id: id, text: kana, kana: true, common: true, tags: [], active: true },
    ]),
    words.map(({ id }) => ({ word_id: id, pos: ['n'], misc: [] })),
    words.flatMap(({ id, text, kana }) => [text, kana].map((key) => ({ key, word_id: id }))),
  );

/** The same numbers every time. */
export function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) | 0;
    return (state >>> 0) / 4_294_967_296;
  };
}

/** A word studied for months in Anki, with its steps, failures and dates, for a reader on this clock. */
export function studiedCard(word: Word, roll: () => number, now: number, timeZone: string): ImportedCard {
  const reviews: ImportedReview[] = [];
  const took = () => 2_000 + Math.floor(roll() * 8_000);
  const dayOf = (at: number) => studyDayOf(at, timeZone, 4);
  let at = now - Math.floor((20 + roll() * 600) * DAY);
  let days = 0;
  for (;;) {
    if (days > 0 && roll() < 0.12) {
      reviews.push([at, 1, took(), -600]);
      at += 11 * MINUTE;
      days = Math.max(1, Math.round(days * 0.3));
    } else if (days === 0) {
      reviews.push([at, 3, took(), -600]);
      at += 12 * MINUTE;
      days = 1;
    } else {
      days = Math.min(300, Math.round(days * (1.6 + roll())) + 1);
    }
    reviews.push([at, roll() < 0.8 ? 3 : 2, took(), days]);
    // Seen on its day at some other hour, or a day or two late.
    const next =
      studyDayStart(dayOf(at) + days + (roll() < 0.2 ? 2 : 0), timeZone, 4) + Math.floor(roll() * 18 * 3_600_000);
    if (next > now) break;
    at = next;
  }
  // Anki says the day, which the browser sends as noon.
  const dueAt = studyDayStart(dayOf(at) + days, timeZone, 4) + 8 * 3_600_000;
  return { word: word.text, reading: word.kana, state: 'review', dueAt, days, addedAt: reviews[0]?.[0], reviews };
}

/** Everything a reader has in the study area and the vocabulary it feeds, to the last column. */
export async function everythingOf(userId: number) {
  const read = (sql: string): Promise<Array<Record<string, unknown>>> => TestDataSource.query(sql, [userId]);
  const {
    weightsAt: _at,
    weightsReviews: _seen,
    weightsLookedAt: _looked,
    ...settings
  } = await loadStudySettings(TestDataSource, userId);
  return {
    // When a word nobody has answered is due says nothing.
    cards: await read(
      `SELECT *, CASE WHEN state > 0 THEN due_at END AS due_at FROM "StudyCard" WHERE user_id = $1 ORDER BY id`,
    ),
    answers: await read('SELECT * FROM "StudyReview" WHERE user_id = $1 ORDER BY card_id, reviewed_at'),
    decks: await read('SELECT id, name, settings, removed_at FROM "StudyDeck" WHERE user_id = $1 ORDER BY id'),
    settings,
    sources: await read(
      `SELECT source, word_ids, states, observed_at, lapses, is_leech, card_count, suspended_count, note_ids
         FROM "UserVocabularySource" WHERE user_id = $1 ORDER BY source`,
    ),
    profile: await read('SELECT known_ids, ignored_ids, learning_count FROM "UserVocabulary" WHERE user_id = $1'),
  };
}

/** Sends a file and looks at it. Returns the import. */
export async function sendFile(
  userId: number,
  cards: readonly ImportedCard[],
  lookup: WordAttributionLookup,
  start: Partial<ImportStart> & { source?: ImportSource } = {},
): Promise<number> {
  const { id } = await startImport(TestDataSource, userId, { source: 'anki', cards: cards.length, ...start });
  // As they come from the request: every card has its list of answers.
  const sent = cards.map((card) => ({ ...card, reviews: card.reviews ?? [] }));
  await addImportCards(TestDataSource, userId, Number(id), 0, sent);
  await beginCheck(TestDataSource, userId, Number(id));
  await checkImport(TestDataSource, id, lookup);
  return Number(id);
}

/** Only the cards and their history. */
export const BARE = { settings: false, media: false };

/** The reader says yes, and the job does it. */
export async function bringIn(
  userId: number,
  id: number,
  lookup: WordAttributionLookup,
  wanted: Partial<Parameters<typeof beginApply>[3]> = {},
): Promise<void> {
  await beginApply(TestDataSource, userId, id, { ...BARE, ...wanted });
  await applyImport(TestDataSource, String(id), lookup);
}
