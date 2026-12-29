import type { AddonDeck, AnkiDeckProblems, AnkiDeckRules, AnkiDeckStatus } from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { StudyRules } from '@brigadasos/nadeshiko-shared/study';
import { NotFoundError } from '@app/errors';
import type { Db } from '@app/services/study/db';
import { IS_APPLYING } from '@app/services/study/import/batches';
import { ON_HOLD } from '../hold';
import { type DayLimits, type PresetRules, zoneOf } from './raw';

/** An Anki deck that a reader reviews here too (task 73). Anki is the master: this is what it last sent. */

export interface Deck {
  id: number;
  name: string;
  /** Its number in Anki, once it has come from there. */
  ankiId: number | null;
  /** The Anki that sent it last. */
  linkId: string | null;
  status: AnkiDeckStatus;
  problems: AnkiDeckProblems;
  sentAt: number | null;
  setup: DeckSetup | null;
  /** The import that is making it a deck of here only (`import/keep.ts`). From then on its Anki has no say in it. */
  leaving: string | null;
}

export interface DeckSetup {
  utcOffset: number;
  dayStartHour: number;
  buttons: 2 | 4;
  /** Of the deck as a whole. */
  limits: DayLimits;
  /** Those of the deck, which go first, and of its subdecks. Each card says which are its own. */
  presets: PresetRules[];
  /** False when that Anki does not look for a quiet day for each review. */
  balances?: boolean;
}

interface DeckRow {
  id: number;
  name: string;
  anki_id: string | null;
  link_id: string | null;
  status: AnkiDeckStatus;
  problems: AnkiDeckProblems | null;
  sent_at: Date | null;
  rules: DeckSetup | null;
  leaving: string | null;
}

/** With the deck as `d`. */
const LEAVING = `(SELECT max(b.id)::text FROM "StudyBatch" b
  WHERE b.user_id = d.user_id AND ${IS_APPLYING} AND b.summary->'leaves' = to_jsonb(d.id))`;

/** The decks of a reader, in the order they were chosen, or only the one with this id. */
export async function loadDecks(db: Db, userId: number, only: number | null = null): Promise<Deck[]> {
  const rows: DeckRow[] = await db.query(
    `SELECT id, name, anki_id, link_id, status, problems, sent_at, rules, ${LEAVING} AS leaving FROM "AnkiDeck" d
      WHERE user_id = $1 AND ($2::int IS NULL OR id = $2) ORDER BY id`,
    [userId, only],
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    ankiId: row.anki_id === null ? null : Number(row.anki_id),
    linkId: row.link_id,
    status: row.status,
    problems: row.problems ?? {},
    sentAt: row.sent_at?.getTime() ?? null,
    setup: row.rules,
    leaving: row.leaving,
  }));
}

/** The deck that an Anki is sending. The reader may have removed it meanwhile, or want it only here. */
export async function deckBeingSent(db: Db, userId: number, id: number): Promise<Deck> {
  const [deck] = await loadDecks(db, userId, id);
  if (!deck || deck.leaving) throw new NotFoundError('The reader has removed this deck');
  return deck;
}

/** On whose clock the days of the deck go: the reader's, when their Anki is on the same one. */
export const deckClock = ({ setup, sentAt }: Deck, timeZone: string): Pick<StudyRules, 'timeZone' | 'dayStartHour'> =>
  setup && sentAt !== null
    ? { timeZone: zoneOf(timeZone, setup.utcOffset, sentAt), dayStartHour: setup.dayStartHour }
    : { timeZone, dayStartHour: 0 };

/** For `applyReview`. With them it gives the days that Anki would, or others that it could. */
export const deckRules = (deck: Deck, timeZone: string): AnkiDeckRules[] =>
  (deck.setup?.presets ?? []).map((preset) => ({ ...preset, ...deckClock(deck, timeZone), asAnki: true }));

/** The answers given here that are not in Anki. */
export const WAITING = `taken_at IS NULL AND undone_at IS NULL AND refused IS NULL`;

/** What the add-on is told of the decks. */
export async function addonDecks(db: Db, userId: number): Promise<AddonDeck[]> {
  const rows: Array<Omit<AddonDeck, 'ankiId'> & { ankiId: string | null }> = await db.query(
    `SELECT id, name, anki_id AS "ankiId", status, status = 'asked' AND NOT ${ON_HOLD} AS "turnOnFsrs",
            (SELECT count(*)::int FROM "AnkiReview" r
              WHERE r.deck_id = d.id AND ${WAITING}) AS answers
       FROM "AnkiDeck" d WHERE user_id = $1 AND ${LEAVING} IS NULL ORDER BY id`,
    [userId],
  );
  return rows.map((row) => ({ ...row, ankiId: row.ankiId === null ? null : Number(row.ankiId) }));
}
