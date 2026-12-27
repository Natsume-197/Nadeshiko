import { isDeepStrictEqual } from 'node:util';
import type { DataSource, EntityManager } from 'typeorm';
import { answersOf } from '@brigadasos/nadeshiko-shared/ankiCards';
import { MAX_NEW_PER_DAY, MAX_RETENTION, MIN_RETENTION } from '@brigadasos/nadeshiko-shared/study';
import type { DeckSettings } from '@brigadasos/nadeshiko-shared/studyApi';
import {
  dateOf,
  historyOf,
  type ImportedCard,
  type ImportedReview,
  type ImportFound,
  type StudyImport,
} from '@brigadasos/nadeshiko-shared/studyImport';
import { InvalidRequestError, NotFoundError } from '@app/errors';
import { chooseIn } from '@app/services/anki/deck/choice';
import { type Deck, loadDecks } from '@app/services/anki/deck/deck';
import { IS_WHOLE, type LoggedAnswer, logOfDeck } from '@app/services/anki/deck/log';
import { NO_LIMIT } from '@app/services/anki/deck/raw';
import { wordsFromDecks } from '@app/services/anki/decks';
import { stateName } from '../cards';
import { changeStudy, type Db } from '../db';
import { awaitNotes } from '../own/fromAnki';
import { loadStudySettings, readDeckSettings, saveStudySettings, type StudySettings } from '../settings';
import { beginApply, findImport, type ImportJob, insertImport, type LeftDeck, makeRoom, takeImport } from './batches';

/**
 * A deck of their Anki that stays only here. Its cards become cards of here, with their dates and all their answers, and
 * the deck that had them goes on by itself. It is an import whose cards the site has already, so it can be taken back like
 * any other. Until its end nothing changes for the reader, who can go on answering, and their Anki is not told of it. What
 * the cards had of their own there comes afterwards (`own/fromAnki.ts`).
 */

/** Cards that wait together. The history of the deck is read whole for each lot. */
const LOT_CARDS = 4_000;

/** Begins to keep a deck, or goes on with one that was left half way. `begun` is false when it is going on already. */
export async function keepDeck(
  dataSource: DataSource,
  userId: number,
  id: number,
  timeZone: string | null,
): Promise<{ import: StudyImport; begun: boolean }> {
  return changeStudy(dataSource, userId, async (db) => {
    const [deck] = await loadDecks(db, userId, id);
    const [here]: Array<{ id: number }> = await db.query(
      `SELECT id FROM "StudyDeck" WHERE anki_deck_id = $1 AND removed_at IS NULL`,
      [id],
    );
    if (!deck || !here) throw new NotFoundError('Deck not found');
    if (deck.leaving) return { import: await findImport(db, userId, Number(deck.leaving)), begun: false };
    const [come]: Array<{ whole: boolean; words: boolean }> = await db.query(
      `SELECT ${IS_WHOLE} AS whole,
              EXISTS (SELECT 1 FROM "AnkiEntry" WHERE deck_id = d.id AND main AND word_id IS NOT NULL) AS words
         FROM "AnkiDeck" d WHERE id = $1`,
      [id],
    );
    if (!come?.whole) throw new InvalidRequestError('What was answered to this deck has not come from Anki yet');
    if (!come.words) throw new InvalidRequestError('This deck has no words of the dictionary');
    await makeRoom(db, userId);
    const [half]: Array<{ id: string }> = await db.query(
      `SELECT id FROM "StudyBatch"
        WHERE user_id = $1 AND kind = 'import' AND summary->'leaves' = to_jsonb($2::int) AND status NOT IN ('done', 'undone')
        ORDER BY id DESC LIMIT 1`,
      [userId, id],
    );
    if (half) {
      await beginApply(db, userId, Number(half.id), { settings: false, media: false });
      return { import: await findImport(db, userId, Number(half.id)), begun: true };
    }
    // For one who has only studied their Anki here, the days are the ones that it has.
    const { started } = await loadStudySettings(db, userId);
    const settings = started || !deck.setup ? null : { dayStartHour: deck.setup.dayStartHour };
    const summary = {
      ...{ source: 'anki' as const, cards: 0, settings, timeZone, withSettings: true },
      ...{ deck: deck.name, leaves: id, into: here.id },
    };
    return { import: await insertImport(db, userId, summary, {}), begun: true };
  });
}

interface Entry {
  card: number;
  word: string;
  reading: string;
  wordId: number;
  state: number;
  suspended: boolean;
  dueAt: Date;
  days: number;
}

/** The cards of a deck that have a word, the new ones first and in their order. The rest can only be in Anki. One that is
 * left for tomorrow there comes tomorrow here too, in the middle of the day like any other. */
const entriesOf = (db: Db, deck: number, cards: readonly number[] | null = null): Promise<Entry[]> =>
  db.query(
    `SELECT card_id::float8 AS card, word, reading, word_id AS "wordId", state, suspended, interval_days AS days,
            greatest(due_at, buried_until + CASE state WHEN 2 THEN interval '12 hours' ELSE interval '0' END) AS "dueAt"
       FROM "AnkiEntry"
      WHERE deck_id = $1 AND main AND word_id IS NOT NULL AND ($2::bigint[] IS NULL OR card_id = ANY($2))
      ORDER BY state <> 0, due_at, card_id`,
    [deck, cards],
  );

/** An answer that was given here to a card of their Anki. */
interface GivenHere {
  id: string;
  card: number;
  at: number;
  rating: number;
  interval: number;
  ms: number;
  /** Its number in the history of Anki, once it is there. */
  row: number | null;
}

/** With the answer as `r`. */
const GIVEN_HERE = `r.client_id AS id, r.card_id::float8 AS card, (extract(epoch FROM r.reviewed_at) * 1000)::float8 AS at,
  r.rating, r.interval, r.duration_ms AS ms, r.row_id::float8 AS row`;

/** All that was answered to a card, there and here. What was given here keeps its number, wherever it is by now. */
function answersTo(log: readonly LoggedAnswer[], given: readonly GivenHere[]): ImportedReview[] {
  const there = new Set(log.map(({ at }) => at));
  const numbers = new Map(given.map(({ row, id }) => [row, id]));
  return (
    historyOf([
      ...answersOf(log).map(
        ([at, rating, ms, interval]): ImportedReview => [at, rating, ms, interval, numbers.get(at), null, 'anki'],
      ),
      ...given
        .filter(({ row }) => row === null || !there.has(row))
        .map(({ at, rating, ms, interval, id }): ImportedReview => [at, rating, ms, interval, id, null, 'anki']),
    ]) ?? []
  );
}

function cardOf(
  { word, reading, wordId, state, suspended, dueAt, days }: Entry,
  more: Partial<ImportedCard>,
): ImportedCard {
  const name = stateName(state);
  return {
    ...{ word, reading, wordId, state: name === 'relearning' ? 'learning' : name },
    ...(suspended ? { paused: true } : {}),
    ...(name === 'new' ? {} : { dueAt: dateOf(dueAt.getTime()) }),
    ...(name === 'review' ? { days: Math.max(1, days) } : {}),
    ...more,
  };
}

function groupByCard<T extends { card: number }>(answers: Iterable<T>): Map<number, T[]> {
  const cards = new Map<number, T[]>();
  for (const answer of answers) {
    const some = cards.get(answer.card);
    if (some) some.push(answer);
    else cards.set(answer.card, [answer]);
  }
  return cards;
}

/** Leaves cards waiting to come in, from the place `n` on, while the reader has not taken it back. */
const addRows = (db: Db, { id }: Pick<ImportJob, 'id'>, n: number, cards: readonly ImportedCard[]): Promise<unknown> =>
  db.query(
    `INSERT INTO "StudyImportRow" (batch_id, n, data)
     SELECT b.id, $2::int + v.n - 1, v.data
       FROM "StudyBatch" b, jsonb_array_elements($3::jsonb) WITH ORDINALITY AS v(data, n)
      WHERE b.id = $1 AND b.status = 'applying'`,
    [id, n, JSON.stringify(cards)],
  );

/** How many words it brings, and how many of them the reader has here already. */
async function foundIn(db: Db, { user_id, summary }: ImportJob, reviews: number): Promise<ImportFound> {
  const [row]: Array<{ words: number; merged: number }> = await db.query(
    `SELECT count(*) FILTER (WHERE NOT here)::int AS words, count(*) FILTER (WHERE here)::int AS merged
       FROM (SELECT DISTINCT e.word_id, EXISTS (
               SELECT 1 FROM "StudyCard" c WHERE c.user_id = $1 AND c.word_id = e.word_id AND c.kind = 0) AS here
               FROM "AnkiEntry" e WHERE e.deck_id = $2 AND e.main AND e.word_id IS NOT NULL) word`,
    [user_id, summary.leaves],
  );
  return {
    ...{ words: row?.words ?? 0, merged: row?.merged ?? 0, reviews },
    ...{ vocabulary: 0, paused: 0, due: 0, pictures: 0, sounds: 0, bytes: 0, unknown: 0, ambiguous: 0, examples: [] },
  };
}

/** Puts all the cards of the deck where the ones of a file wait. False when the reader has taken it back. */
export async function fillRows(db: Db, job: ImportJob): Promise<boolean> {
  const { leaves = 0 } = job.summary;
  await db.query('DELETE FROM "StudyImportRow" WHERE batch_id = $1', [job.id]);
  const entries = await entriesOf(db, leaves);
  let reviews = 0;
  let added = 0;
  for (let from = 0; from < entries.length; from += LOT_CARDS) {
    const lot = entries.slice(from, from + LOT_CARDS);
    const cards = new Set(lot.map(({ card }) => card));
    const answers: LoggedAnswer[] = [];
    for await (const part of logOfDeck(db, leaves)) {
      for (const answer of part) if (cards.has(answer.card)) answers.push(answer);
    }
    const log = groupByCard(answers);
    const given = groupByCard(
      (await db.query(
        `SELECT ${GIVEN_HERE} FROM "AnkiReview" r
          WHERE r.deck_id = $1 AND r.card_id = ANY($2::bigint[]) AND r.undone_at IS NULL AND r.refused IS NULL`,
        [leaves, [...cards]],
      )) as GivenHere[],
    );
    const rows = lot.map((entry) => {
      // Anki numbers a card by the moment when it was made. New words come by that moment here, and there by their place.
      const made = dateOf(entry.card) ?? job.created_at.getTime();
      if (entry.state === 0) added = Math.max(added + 1, made);
      const history = answersTo(log.get(entry.card) ?? [], given.get(entry.card) ?? []);
      reviews += history.filter(([, rating]) => rating > 0).length;
      return cardOf(entry, { addedAt: entry.state === 0 ? added : made, reviews: history });
    });
    await addRows(db, job, from, rows);
    if (!(await takeImport(db, job.id, 'applying'))) return false;
  }
  const found = job.summary.found ?? (await foundIn(db, job, reviews));
  return (await takeImport(db, job.id, 'applying', { filled: true, cards: entries.length, found })) !== null;
}

/** What was answered to the deck while its cards came in waits its turn too. False when there is nothing, or nothing that is
 * not among the ones `tried`. */
export async function addLateRows(db: Db, job: ImportJob, tried: Set<string>): Promise<boolean> {
  const { leaves = 0, cards } = job.summary;
  const answers: GivenHere[] = await db.query(
    `SELECT ${GIVEN_HERE} FROM "AnkiReview" r JOIN "AnkiEntry" e ON e.deck_id = r.deck_id AND e.card_id = r.card_id
      WHERE r.deck_id = $2 AND r.undone_at IS NULL AND r.refused IS NULL AND e.main AND e.word_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM "StudyCard" c JOIN "StudyReview" s ON s.card_id = c.id
                         WHERE c.user_id = $1 AND c.word_id = e.word_id AND c.kind = 0
                           AND s.reviewed_at BETWEEN r.reviewed_at - interval '1 second'
                                                 AND r.reviewed_at + interval '1 second')`,
    [job.user_id, leaves],
  );
  const late = groupByCard(answers.filter(({ id }) => !tried.has(id)));
  if (late.size === 0) return false;
  for (const { id } of answers) tried.add(id);
  const entries = await entriesOf(db, leaves, [...late.keys()]);
  await addRows(
    db,
    job,
    cards,
    entries.map((entry) => cardOf(entry, { reviews: answersTo([], late.get(entry.card) ?? []) })),
  );
  await takeImport(db, job.id, 'applying', { cards: cards + entries.length });
  return true;
}

/** What the deck went by there, where the settings of the reader say something else. */
function settingsThere({ setup }: Deck, usual: StudySettings): DeckSettings {
  const [preset] = setup?.presets ?? [];
  if (!setup || !preset) return {};
  const { fresh, reviews } = setup.limits;
  const there = readDeckSettings({
    newPerDay: Math.min(MAX_NEW_PER_DAY, fresh),
    // Here a 0 is no limit, and nobody studies with one of none.
    ...(reviews > 0 ? { maxReviews: reviews >= NO_LIMIT ? 0 : reviews } : {}),
    retention: Math.min(MAX_RETENTION, Math.max(MIN_RETENTION, preset.retention)),
    learningSteps: preset.learningSteps.filter((step) => step <= 1440).slice(0, 6),
  });
  const { newPerDay, retention, options } = usual;
  const here: DeckSettings = {
    newPerDay,
    retention,
    maxReviews: options.maxReviews,
    learningSteps: options.learningSteps,
  };
  return Object.fromEntries(
    Object.entries(there).filter(([key, value]) => !isDeepStrictEqual(value, here[key as keyof DeckSettings])),
  );
}

/** The end: the deck is of here, set up as it was there, and it is no longer among the ones of their Anki. The answers that
 * were given here stay, for whoever takes it back. */
export async function leaveAnki(
  db: EntityManager,
  { id, user_id: userId, summary }: ImportJob,
): Promise<LeftDeck | null> {
  const { leaves, into } = summary;
  const decks = await loadDecks(db, userId);
  const deck = decks.find((one) => one.id === leaves);
  if (!deck || into === undefined) return null;
  const usual = await loadStudySettings(db, userId);
  const settings = settingsThere(deck, usual);
  // What this deck says already goes before.
  const [own]: Array<{ settings: DeckSettings }> = await db.query(
    `WITH before AS (SELECT id, settings FROM "StudyDeck" WHERE id = $1 FOR UPDATE),
          changed AS (UPDATE "StudyDeck" SET settings = $2::jsonb || settings WHERE id = $1)
     SELECT settings FROM before`,
    [into, JSON.stringify(settings)],
  );
  await db.query(
    `UPDATE "StudyReview" s SET origin = 0 FROM "AnkiReview" r
      WHERE r.deck_id = $2 AND s.user_id = r.user_id AND s.client_id = r.client_id AND s.batch_id = $1`,
    [id, deck.id],
  );
  await awaitNotes(db, userId, id, deck.id);
  await db.query(`DELETE FROM "AnkiDeck" WHERE id = $1`, [deck.id]);
  const names = decks.map(({ name }) => name);
  const left = names.filter((name) => name !== deck.name);
  if (left.length > 0) await wordsFromDecks(db, userId, names, left);
  // Without a choice of theirs, the buttons were the ones that they use in their Anki.
  const { buttons } = usual.options;
  if ((await loadStudySettings(db, userId)).options.buttons !== buttons) {
    await saveStudySettings(db, userId, { options: { buttons } });
  }
  const added = Object.entries(settings).filter(([key]) => !(key in (own?.settings ?? {})));
  return { id: deck.id, name: deck.name, into, settings: Object.fromEntries(added) };
}

/** Chooses the deck again, as it was before: its cards come with the next turn of their Anki, and what they lack of what was
 * answered here goes there. */
export async function returnDeck(db: Db, userId: number, { id, name, into, settings }: LeftDeck): Promise<void> {
  const [own]: Array<{ settings: DeckSettings }> = await db.query(
    `SELECT settings FROM "StudyDeck" WHERE id = $1 AND removed_at IS NULL AND anki_deck_id IS NULL FOR UPDATE`,
    [into],
  );
  const back = await chooseIn(db, userId, name, own ? into : null);
  const same = Object.entries(settings).filter(([key, value]) =>
    isDeepStrictEqual(own?.settings[key as keyof DeckSettings], value),
  );
  await db.query(`UPDATE "StudyDeck" SET settings = settings - $2::text[] WHERE id = $1`, [
    into,
    same.map(([key]) => key),
  ]);
  await db.query(`UPDATE "AnkiReview" SET deck_id = $3 WHERE user_id = $1 AND deck_id = $2`, [userId, id, back]);
}
