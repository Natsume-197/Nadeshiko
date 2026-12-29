import type { DataSource } from 'typeorm';
import { wordOf } from '@brigadasos/nadeshiko-shared/ankiCards';
import type { AnkiDeckDone, AnkiDeckListing, AnkiListedCard } from '@brigadasos/nadeshiko-shared/ankiDeck';
import { parseStudyCardKey, type StudySchedule } from '@brigadasos/nadeshiko-shared/study';
import { studyDayIso, studyDayOf, DAY_MS } from '@brigadasos/nadeshiko-shared/studyDay';
import { InvalidRequestError } from '@app/errors';
import { toHiragana } from '@app/services/parser/combine/kana';
import type { WordAttributionLookup } from '@app/services/search/segmentDocument/wordAttribution';
import { stateCode, stateName } from '@app/services/study/cards';
import { changeStudy, type Db, sqlTime } from '@app/services/study/db';
import { findWords } from '@app/services/study/import/words';
import { loadStudySettings } from '@app/services/study/settings';
import { cleanAnkiFieldValue } from '@app/services/vocabulary/importers';
import { answersSince, cardsNow } from './cards';
import { type Deck, deckBeingSent, deckClock, deckRules } from './deck';
import { dayStarts, presetRules, scheduleOf } from './raw';

/** Every card of the deck, for the reader's lists and figures: which word it has, and where that word stands. */

const SUSPENDED = -1;
/** Put off until tomorrow, by the reader or because another card of its note is of today. */
const BURIED = [-2, -3];
/** Characters of a word. Some readers have whole sentences in its place. */
const MAX_TEXT = 200;
/** What a preset decides does not matter here: a list only says when a card comes back. */
const ANY_PRESET = presetRules(null, null);

/** What a field says in its first line. */
const textOf = (html: string): string => {
  const lines = html.split(/<\/?(?:br|div|p|li)\b[^>]*>/i).map((line) => cleanAnkiFieldValue(line).cleaned);
  return (lines.find(Boolean) ?? '').slice(0, MAX_TEXT);
};

interface EntryWord {
  word: string;
  reading: string;
  wordId: number | null;
}

async function wordsOf(
  db: Db,
  userId: number,
  cards: readonly AnkiListedCard[],
  lookup: WordAttributionLookup,
): Promise<EntryWord[]> {
  const asked = cards.map(({ word, reading, wordId }) => ({
    ...wordOf(word, reading),
    wordId: wordId ?? undefined,
    state: 'review' as const,
  }));
  const found = await findWords(db, userId, asked, lookup);
  return cards.map((card, i) => {
    const one = found[i];
    const known = typeof one === 'object' ? parseStudyCardKey(one.key) : null;
    if (known) return { word: asked[i]?.word ?? '', reading: known.reading, wordId: known.wordId };
    const word = textOf(card.word);
    return { word, reading: toHiragana(textOf(card.reading) || word), wordId: null };
  });
}

/** A review comes back on a day and not at an hour. The middle of that day is in it too on the clock of the reader, whose
 * days may begin at another hour here. */
const comesBack = ({ state, dueAt }: StudySchedule) => sqlTime(state === 'review' ? dueAt + DAY_MS / 2 : dueAt);

/** The columns that a schedule fills, in the order of `SCHEDULE_COLUMNS`. */
const scheduleValues = (schedules: readonly StudySchedule[]): unknown[] => [
  schedules.map(({ state }) => stateCode(state)),
  schedules.map(comesBack),
  schedules.map(({ lastReviewAt }) => sqlTime(lastReviewAt)),
  schedules.map(({ intervalDays }) => intervalDays),
  schedules.map(({ stability }) => stability),
  schedules.map(({ difficulty }) => difficulty),
  schedules.map(({ reps }) => reps),
  schedules.map(({ lapses }) => lapses),
];
const SCHEDULE_COLUMNS = 'state, due_at, last_review_at, interval_days, stability, difficulty, reps, lapses';
const SCHEDULE_TYPES = ['smallint', 'timestamptz', 'timestamptz', 'int', 'real', 'real', 'int', 'int'];
const arrays = (from: number, types: readonly string[]) => types.map((type, i) => `$${from + i}::${type}[]`).join(', ');

/** The words of a deck and what was done with it each day, for the file with all that the site has of a reader. */
export async function exportListing(db: Db, { id }: Deck) {
  const words: Array<{ card: number; state: number }> = await db.query(
    `SELECT card_id::float8 AS card, word, reading, state, suspended, CASE WHEN state <> 0 THEN due_at END AS "dueAt",
            last_review_at AS "lastReviewAt", interval_days AS "intervalDays", stability, difficulty, reps, lapses
       FROM "AnkiEntry" WHERE deck_id = $1 ORDER BY card_id`,
    [id],
  );
  const [deck]: Array<{ history: AnkiDeckDone[] | null }> = await db.query(
    `SELECT history FROM "AnkiDeck" WHERE id = $1`,
    [id],
  );
  return {
    words: words.map((word) => ({ ...word, state: stateName(word.state) })),
    days: (deck?.history ?? []).map(
      ([
        day,
        answers,
        cards,
        durationMs,
        begun,
        young,
        youngRemembered,
        known,
        knownRemembered,
        learned,
        ...kinds
      ]) => ({
        day: studyDayIso(day),
        answers,
        words: cards,
        durationMs,
        begun,
        young,
        youngRemembered,
        known,
        knownRemembered,
        learned,
        buttons: kinds[0],
        durations: kinds[1],
        hours: kinds[2],
      }),
    ),
  };
}

/** How far ahead the next review of a card looks for a quiet day. */
const LOAD_DAYS = 400;

/** Reviews already on each study day of each of these decks, but for those of an Anki that does not look for the quiet
 * ones. */
export async function loadDeckLoads(
  db: Db,
  decks: readonly Deck[],
  timeZone: string,
): Promise<Record<number, Array<[number, number]>>> {
  const balanced = decks.filter(({ setup }) => setup && setup.balances !== false);
  if (balanced.length === 0) return {};
  const rows: Array<{ deck_id: number; due_at: Date; count: number }> = await db.query(
    `SELECT deck_id, due_at, count(*)::int AS count FROM "AnkiEntry"
      WHERE deck_id = ANY($1::int[]) AND state = ${stateCode('review')} AND NOT suspended
        AND due_at > now() AND due_at < now() + make_interval(days => ${LOAD_DAYS})
      GROUP BY deck_id, due_at`,
    [balanced.map(({ id }) => id)],
  );
  return Object.fromEntries(
    balanced.map((deck) => {
      const { timeZone: zone, dayStartHour } = deckClock(deck, timeZone);
      const load = new Map<number, number>();
      for (const { due_at, count } of rows.filter(({ deck_id }) => deck_id === deck.id)) {
        const day = studyDayOf(due_at.getTime(), zone, dayStartHour);
        load.set(day, (load.get(day) ?? 0) + count);
      }
      return [deck.id, [...load]];
    }),
  );
}

/** What was answered here counts at once in the lists too. */
export async function moveEntries(db: Db, deckId: number, cards: ReadonlyMap<number, StudySchedule>): Promise<void> {
  await db.query(
    `UPDATE "AnkiEntry" e SET buried_until = NULL,
            (${SCHEDULE_COLUMNS}) = (SELECT ${SCHEDULE_COLUMNS.replace(/\w+/g, 's.$&')})
       FROM unnest($2::bigint[], ${arrays(3, SCHEDULE_TYPES)}) AS s(card_id, ${SCHEDULE_COLUMNS})
      WHERE e.deck_id = $1 AND e.card_id = s.card_id`,
    [deckId, [...cards.keys()], ...scheduleValues([...cards.values()])],
  );
}

/** Keeps a piece of the list, in place of what there was between its two ends. */
export async function saveListing(
  dataSource: DataSource,
  userId: number,
  sent: AnkiDeckListing,
  lookup: WordAttributionLookup,
): Promise<void> {
  const { timeZone } = await loadStudySettings(dataSource, userId);
  await deckBeingSent(dataSource, userId, sent.deck);
  const words = await wordsOf(dataSource, userId, sent.cards, lookup);
  await changeStudy(dataSource, userId, async (db) => {
    const deck = await deckBeingSent(db, userId, sent.deck);
    if (!deck.setup) throw new InvalidRequestError('The list of a deck comes after its cards');
    const clock = deckClock(deck, timeZone);
    const dayAt = dayStarts(sent, clock.timeZone, clock.dayStartHour);
    const ids = sent.cards.map(({ row: [id] }) => id);
    // That Anki may not have the answers given here yet.
    const answers = await answersSince(db, deck.id, ids);
    const answered = await cardsNow(db, deck.id, deckRules(deck, timeZone), answers.keys(), answers);
    const schedules = sent.cards.map(({ row }): StudySchedule => {
      const now = answered.get(row[0])?.schedule ?? scheduleOf(row, ANY_PRESET, dayAt);
      // A new card has a place in the queue of its deck, and no date.
      return now.state === 'new' ? { ...now, dueAt: Math.min(1e12, Math.max(0, row[4]) * 1000) } : now;
    });
    const columns = `card_id, note_id, main, word, reading, word_id, suspended, buried_until, ${SCHEDULE_COLUMNS}`;
    const types = ['bigint', 'bigint', 'boolean', 'text', 'text', 'int', 'boolean', 'timestamptz', ...SCHEDULE_TYPES];
    const excluded = columns.replace(/\w+/g, 'EXCLUDED.$&');
    await db.query(
      `INSERT INTO "AnkiEntry" AS e (deck_id, ${columns}) SELECT $1::int, * FROM unnest(${arrays(2, types)})
       ON CONFLICT (deck_id, card_id) DO UPDATE SET (${columns}) = (SELECT ${excluded})
        WHERE (${columns.replace(/\w+/g, 'e.$&')}) IS DISTINCT FROM (${excluded})`,
      [
        deck.id,
        ids,
        sent.cards.map(({ note }) => note),
        sent.cards.map(({ main }) => main),
        words.map(({ word }) => word),
        words.map(({ reading }) => reading),
        words.map(({ wordId }) => wordId),
        sent.cards.map(({ row: [, , , queue] }) => queue === SUSPENDED),
        sent.cards.map(({ row: [, , , queue] }) => (BURIED.includes(queue) ? sqlTime(sent.ends) : null)),
        ...scheduleValues(schedules),
      ],
    );
    await db.query(
      `DELETE FROM "AnkiEntry" e WHERE deck_id = $1 AND card_id > $2 AND ($3::bigint IS NULL OR card_id <= $3)
          AND NOT EXISTS (SELECT 1 FROM unnest($4::bigint[]) k WHERE k = e.card_id)`,
      [deck.id, sent.after ?? 0, sent.until, ids],
    );
    if (sent.history) {
      await db.query(`UPDATE "AnkiDeck" SET history = $2::jsonb WHERE id = $1`, [
        deck.id,
        JSON.stringify(sent.history),
      ]);
      // It was here before, and what was answered to it then is in its history: it counts with it, and not by itself.
      await db.query(
        `UPDATE "AnkiReview" r SET deck_id = $2 FROM "AnkiEntry" e
          WHERE e.deck_id = $2 AND r.user_id = $1 AND r.card_id = e.card_id AND r.taken_at IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM "AnkiDeck" d WHERE d.id = r.deck_id)`,
        [userId, deck.id],
      );
    }
  });
}
