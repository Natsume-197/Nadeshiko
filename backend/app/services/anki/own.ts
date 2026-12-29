import { buffer } from 'node:stream/consumers';
import type { DataSource } from 'typeorm';
import { ankiGuid, ankiReviews, ankiStepsLeft } from '@brigadasos/nadeshiko-shared/ankiHistory';
import {
  type AddonOwnCard,
  type AddonOwnDelivery,
  type AddonOwnResult,
  ANKI_OWN_DECK,
  ANKI_OWN_TAG,
  type AnkiOwnState,
  type OwnNote,
  type OwnNoteType,
} from '@brigadasos/nadeshiko-shared/ankiOwn';
import { parseStudyCardKey, type StudyRules } from '@brigadasos/nadeshiko-shared/study';
import type { ExportedReview } from '@brigadasos/nadeshiko-shared/studyApi';
import { studyDayIso, studyDayOf } from '@brigadasos/nadeshiko-shared/studyDay';
import { NotFoundError } from '@app/errors';
import { CARD_COLUMNS, keyOfRow, scheduleOfRow, type StudyCardRow } from '@app/services/study/cards';
import { changeStudy, type Db } from '@app/services/study/db';
import { cardHistories, exportStudyPage } from '@app/services/study/export';
import { findOwnFile } from '@app/services/study/own/files';
import type { StudyReader } from '@app/services/study/session';
import { loadStudySettings, rulesOf } from '@app/services/study/settings';
import { isOnHold } from './hold';
import { LINKED } from './links';

/**
 * The words that a reader studies here, in a deck of their own in their Anki (task 73). They go on being cards of ours:
 * what is answered here goes there, and what is answered there comes back as from any deck (`reviews.ts`).
 */

/** Cards in one delivery, and bytes of the files that go inside. The add-on asks again until there are none. */
const DELIVERY = 50;
const DELIVERY_BYTES = 6_000_000;
/** The add-on reads answers of up to 10 MB, and a card can have three of these, a third larger as text. */
const MAX_FILE_BYTES = 2_000_000;
/** Without an answer for these seconds, a reader has stopped. Until then each one can be undone here. */
const PAUSE = 30;

/**
 * The cards `c` of reader `$1` that go there: the ones to read, but not what came from Anki, which is there already, nor
 * the words of the decks that are reviewed in both places. They would be asked twice.
 */
const GOES = `c.kind = 0 AND c.removed_at IS NULL AND c.added_from <> 'anki' AND NOT EXISTS (
  SELECT 1 FROM "AnkiEntry" e JOIN "AnkiDeck" d ON d.id = e.deck_id WHERE d.user_id = $1 AND e.word_id = c.word_id)`;
/** Of a card with a note, `o`: it went to an Anki that is no longer linked. The one that is now may be another. It goes
 * again, and where it is already, nothing is added. */
const LOST = `(o.sent_at IS NOT NULL AND NOT o.gone AND NOT EXISTS (SELECT 1 FROM "AnkiLink" l WHERE l.id = o.sent_by))`;
/** Those that a browser has to make a note of, for the Anki that there is. */
const LACKING = `${GOES} AND EXISTS (SELECT 1 FROM "AnkiLink" WHERE user_id = $1)
  AND NOT EXISTS (SELECT 1 FROM "AnkiOwnCard" o WHERE o.card_id = c.id AND NOT ${LOST})`;
/** Of the ones with a note, `o`, those with something that Anki does not have. */
const WAITS = `NOT o.gone AND (o.sent_at IS NULL AND ${GOES}
  OR NOT ${LOST} AND o.sent_at IS NOT NULL AND o.waiting <> '{}' AND c.removed_at IS NULL)`;
const IS_ON = `EXISTS (SELECT 1 FROM "AnkiOwnDeck" WHERE user_id = $1 AND "on")`;

export async function isOwnDeckOn(db: Db, userId: number): Promise<boolean> {
  const [row]: Array<{ on: boolean }> = await db.query(`SELECT ${IS_ON} AS "on"`, [userId]);
  return row?.on ?? false;
}

export async function ownState(db: Db, userId: number): Promise<AnkiOwnState> {
  const [row]: AnkiOwnState[] = await db.query(
    `SELECT ${IS_ON} AS "on", count(o.sent_at) FILTER (WHERE NOT o.gone AND NOT ${LOST})::int AS there,
            (count(*) FILTER (WHERE o.card_id IS NOT NULL AND o.sent_at IS NULL AND NOT o.gone AND ${GOES}))::int AS waiting,
            (count(*) FILTER (WHERE ${LACKING}))::int AS lacking
       FROM "StudyCard" c LEFT JOIN "AnkiOwnCard" o ON o.card_id = c.id WHERE c.user_id = $1 AND c.kind = 0`,
    [userId],
  );
  return row ?? { on: false, there: 0, waiting: 0, lacking: 0 };
}

/** Cards that an Anki could take now, for the add-on to know whether to ask. */
export async function countOwnWaiting(db: Db, userId: number): Promise<number> {
  const [row]: Array<{ count: number }> = await db.query(
    `SELECT count(*)::int AS count FROM "AnkiOwnCard" o JOIN "StudyCard" c ON c.id = o.card_id
      WHERE o.user_id = $1 AND ${IS_ON} AND ${WAITS}`,
    [userId],
  );
  return row?.count ?? 0;
}

/**
 * Turns it on, or off: then nothing more goes, and what is in Anki stays there. Turning it on again brings back what the
 * reader deleted there.
 */
export async function setOwnDeck(
  dataSource: DataSource,
  userId: number,
  on: boolean,
  type: OwnNoteType | null,
): Promise<void> {
  await changeStudy(dataSource, userId, async (db) => {
    if (!on || !type) {
      await db.query(`UPDATE "AnkiOwnDeck" SET "on" = false WHERE user_id = $1`, [userId]);
      return;
    }
    const links: unknown[] = await db.query(`SELECT 1 FROM ${LINKED} WHERE l.user_id = $1 LIMIT 1`, [userId]);
    if (links.length === 0) throw new NotFoundError('No Anki is linked');
    await db.query(
      `INSERT INTO "AnkiOwnDeck" (user_id, "on", note_type) VALUES ($1, true, $2::jsonb)
       ON CONFLICT (user_id) DO UPDATE SET "on" = true, note_type = EXCLUDED.note_type`,
      [userId, JSON.stringify(type)],
    );
    await db.query('DELETE FROM "AnkiOwnCard" WHERE user_id = $1 AND gone', [userId]);
  });
}

/** A page of the cards without a note, with all that it shows. */
export const cardsLackingNote = (
  db: DataSource,
  reader: StudyReader,
  after: string,
  limit: number,
  locale: 'en' | 'es',
) => exportStudyPage(db, reader, { after, limit, content: true, locale, only: LACKING });

/** Keeps the notes that a browser made. One that is here already changes nothing. */
export async function saveOwnNotes(dataSource: DataSource, userId: number, notes: readonly OwnNote[]): Promise<void> {
  const cards = notes.flatMap(({ key, ...note }) => {
    const word = parseStudyCardKey(key);
    return word?.kind === 'reading' ? [{ word, note }] : [];
  });
  await changeStudy(dataSource, userId, (db) =>
    db.query(
      `INSERT INTO "AnkiOwnCard" (card_id, user_id, note)
       SELECT c.id, $1, v.note FROM unnest($2::int[], $3::text[], $4::jsonb[]) AS v(word_id, reading, note)
         JOIN "StudyCard" c ON c.user_id = $1 AND c.word_id = v.word_id AND c.reading = v.reading
        WHERE ${IS_ON} AND ${LACKING}
       ON CONFLICT (card_id) DO UPDATE SET note = EXCLUDED.note, waiting = '{}', claimed = '{}', claimed_by = NULL,
         claimed_at = NULL, sent_by = NULL, sent_at = NULL`,
      [
        userId,
        cards.map(({ word }) => word.wordId),
        cards.map(({ word }) => word.reading),
        cards.map(({ note }) => JSON.stringify(note)),
      ],
    ),
  );
}

type OwnRow = StudyCardRow & { made: Omit<OwnNote, 'key'> | null; waiting: string[]; sent: boolean };

/** The files of a note as the add-on takes them: ours by their address, and the reader's own inside. */
async function filesOf(db: Db, userId: number, media: OwnNote['media']): Promise<{ files: Files; bytes: number }> {
  const files: Files = [];
  let bytes = 0;
  for (const { name, url } of media) {
    if (url) {
      files.push({ name, url });
      continue;
    }
    const own = await findOwnFile(db, userId, name);
    // Without it the card is still worth having.
    if (!own || !('read' in own) || own.size > MAX_FILE_BYTES) continue;
    const data = await buffer(await own.read({ start: 0, end: own.size - 1 })).catch(() => null);
    if (!data) continue;
    files.push({ name, data: data.toString('base64') });
    bytes += data.length;
  }
  return { files, bytes };
}
type Files = NonNullable<AddonOwnCard['note']>['media'];

const STATES = { new: 0, learning: 1, review: 2, relearning: 3 } as const;

function noteOf(
  row: OwnRow,
  made: Omit<OwnNote, 'key'>,
  media: Files,
  reviews: ExportedReview[],
  rules: StudyRules,
): AddonOwnCard['note'] {
  const schedule = scheduleOfRow(row);
  const { state, dueAt, intervalDays, reps, lapses } = schedule;
  return {
    ...made,
    media,
    suspended: row.suspended_at !== null,
    type: STATES[state],
    day: state === 'review' ? studyDayIso(studyDayOf(dueAt, rules.timeZone, rules.dayStartHour)) : null,
    dueAt,
    interval: state === 'relearning' ? 1 : intervalDays,
    reps,
    lapses,
    left: ankiStepsLeft(schedule, rules),
    log: ankiReviews({ key: keyOfRow(row), reviews }, rules).map((one) => [
      one.at,
      one.ease,
      one.interval,
      one.lastInterval,
      one.factor,
      one.ms,
      one.kind,
    ]),
  };
}

/** Seconds that a reader who is answering may still go on. Null when they are not. */
async function stillAnswering(db: Db, userId: number): Promise<number | null> {
  const [row]: Array<{ wait: number | null }> = await db.query(
    `SELECT ceil(EXTRACT(epoch FROM max(reviewed_at) - now()) + $2)::int AS wait FROM "StudyReview"
      WHERE user_id = $1 AND origin = 0 AND undone_at IS NULL
        AND reviewed_at > now() - $2 * interval '1 second' AND reviewed_at <= now()`,
    [userId, PAUSE],
  );
  return row?.wait && row.wait > 0 ? row.wait : null;
}

/**
 * The next cards for this Anki, which has ten minutes to say that it has them or gets them again. Another Anki waits a day
 * for a note: until the first one syncs, it can't see that it is there, and would make a second one.
 */
export async function claimOwn(dataSource: DataSource, userId: number, linkId: string): Promise<AddonOwnDelivery> {
  const nothing = { deck: ANKI_OWN_DECK, tag: ANKI_OWN_TAG, type: null, cards: [], wait: null };
  if ((await isOnHold(dataSource)) || !(await isOwnDeckOn(dataSource, userId))) return nothing;
  const wait = await stillAnswering(dataSource, userId);
  if (wait) return { ...nothing, wait };
  const rules = rulesOf(await loadStudySettings(dataSource, userId));
  return changeStudy(dataSource, userId, async (db) => {
    // An answer that was taken back does not go.
    await db.query(
      `UPDATE "AnkiOwnCard" o SET waiting = ARRAY(
          SELECT r.client_id FROM "StudyReview" r
           WHERE r.user_id = $1 AND r.client_id = ANY(o.waiting) AND r.undone_at IS NULL)
        WHERE o.user_id = $1 AND o.waiting <> '{}'`,
      [userId],
    );
    const [deck]: Array<{ note_type: OwnNoteType }> = await db.query(
      `SELECT note_type FROM "AnkiOwnDeck" WHERE user_id = $1`,
      [userId],
    );
    const rows: OwnRow[] = await db.query(
      `SELECT ${CARD_COLUMNS}, o.note AS made, o.waiting, o.sent_at IS NOT NULL AS sent
         FROM "AnkiOwnCard" o JOIN "StudyCard" c ON c.id = o.card_id
        WHERE o.user_id = $1 AND ${WAITS}
          AND (o.claimed_at IS NULL OR o.claimed_at < now() - interval '1 day'
               OR (o.claimed_by = $2 OR o.sent_at IS NOT NULL
                   OR NOT EXISTS (SELECT 1 FROM "AnkiLink" l WHERE l.id = o.claimed_by)) AND o.claimed_at < now() - interval '10 minutes')
        ORDER BY o.sent_at IS NULL, c.id LIMIT $3`,
      [userId, linkId, DELIVERY],
    );
    // Their Anki needs all of it, for its dates to be the ones of here.
    const histories = await cardHistories(
      db,
      rows.map((row) => row.id),
      true,
    );
    const cards: AddonOwnCard[] = [];
    let total = 0;
    for (const row of rows) {
      const reviews = histories.get(row.id) ?? [];
      const made = row.sent ? null : row.made;
      const { files, bytes } = await filesOf(db, userId, made?.media ?? []);
      if (cards.length > 0 && total + bytes > DELIVERY_BYTES) break;
      total += bytes;
      const waiting = new Set(row.waiting);
      cards.push({
        id: row.id,
        guid: ankiGuid(keyOfRow(row)),
        note: made && noteOf(row, made, files, reviews, rules),
        // Whoever has the note already, from a file of ours, lacks any of them.
        answers: reviews
          .filter(({ id, rating, origin }) => rating > 0 && (made ? origin === 'web' : waiting.has(id)))
          .map(({ id, at, rating, interval, ms }) => ({ id, at, rating, interval, steps: interval < 0, ms })),
      });
    }
    await db.query(
      `UPDATE "AnkiOwnCard" SET claimed = waiting, claimed_by = $2, claimed_at = now() WHERE card_id = ANY($1::bigint[])`,
      [cards.map(({ id }) => id), linkId],
    );
    return { ...nothing, type: deck?.note_type ?? null, cards };
  });
}

/**
 * What became of the cards an Anki took. Saying it again changes nothing. That one is gone only counts from the Anki it went
 * to, or when that one is no longer linked: another may not have synced yet.
 */
export async function finishOwn(
  dataSource: DataSource,
  userId: number,
  linkId: string,
  results: readonly AddonOwnResult[],
): Promise<void> {
  const idsOf = (gone: boolean) => results.filter((one) => Boolean(one.gone) === gone).map(({ id }) => id);
  await changeStudy(dataSource, userId, async (db) => {
    await db.query(
      `UPDATE "AnkiOwnCard" SET note = NULL, sent_at = COALESCE(sent_at, now()), sent_by = COALESCE(sent_by, $3::uuid),
              waiting = ARRAY(SELECT unnest(waiting) EXCEPT SELECT unnest(claimed)), claimed = '{}', claimed_at = NULL
        WHERE user_id = $1 AND card_id = ANY($2::bigint[]) AND claimed_by = $3::uuid AND claimed_at IS NOT NULL`,
      [userId, idsOf(false), linkId],
    );
    await db.query(
      `UPDATE "AnkiOwnCard" o SET gone = true, waiting = '{}', claimed = '{}'
        WHERE user_id = $1 AND card_id = ANY($2::bigint[]) AND claimed_by = $3::uuid AND sent_at IS NOT NULL
          AND (sent_by = $3::uuid OR NOT EXISTS (SELECT 1 FROM "AnkiLink" l WHERE l.id = o.sent_by))`,
      [userId, idsOf(true), linkId],
    );
  });
}
