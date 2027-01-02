import {
  parseStudyCardKey,
  isCharacterTarget,
  isKanaTarget,
  kanjiTarget,
  targetCharacter,
  KNOWN_INTERVAL_DAYS,
  RATING_FAILED,
  STRUGGLING_LAPSES,
  studyCardKey,
  type DayLoad,
  type StudyKind,
  type StudySchedule,
  type StudyState,
} from '@brigadasos/nadeshiko-shared/study';
import { wordSummaries } from '@app/services/dictionary/vocabulary';
import { toHiragana } from '@app/services/parser/combine/kana';
import { ankiCardKey, isAnkiDeck } from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { Db } from './db';
import type { StudySettings } from './settings';
import { askedInAnki, THEIR_DECKS } from './theirAnki';
import { dayOf, startOfDay, todayOf } from './settings';
import { sqlTime } from './db';

const STATES: readonly StudyState[] = ['new', 'learning', 'review', 'relearning'];
/** Each one is kept by its place. The 1 was of a kind of card that is no more. */
const KINDS: ReadonlyArray<StudyKind | null> = ['reading', null, 'writing', 'recognition', 'card'];
export const stateCode = (state: StudyState): number => STATES.indexOf(state);
export const stateName = (code: number): StudyState => STATES[code] ?? 'new';
export const kindCode = (kind: StudyKind): number => KINDS.indexOf(kind);

/** Where a card was added. */
export const STUDY_ORIGINS = ['word', 'scene', 'episode', 'collection', 'list', 'import', 'anki'] as const;
export type StudyOrigin = (typeof STUDY_ORIGINS)[number];

export interface StudyCardRow {
  /** `bigint`, which the driver hands over as text. */
  id: string;
  /** For kanji the target is the skill-specific negative id and the form is the character itself. A card of no word has the
   * one of `noteTarget`, and `noteCard` as its form. */
  word_id: number;
  reading: string;
  kind: number;
  state: number;
  step: number;
  stability: number | null;
  difficulty: number | null;
  /** What FSRS-7 keeps besides; null for a card that FSRS-6 saw last. */
  stability_slow: number | null;
  stability_fast: number | null;
  due_at: Date;
  last_review_at: Date | null;
  interval_days: number;
  reps: number;
  lapses: number;
  suspended_at: Date | null;
  removed_at: Date | null;
  segment_id: number | null;
  pinned: boolean;
  added_from: string;
  /** The source that gave the word. Null for one that the reader saved or brought. */
  source_id: number | null;
  deck_id: number | null;
  meaning: string | null;
  note: string | null;
}

export const CARD_COLUMNS = `c.id, c.word_id, c.reading, c.kind, c.state, c.step, c.stability, c.difficulty, c.stability_slow,
  c.stability_fast, c.due_at, c.last_review_at, c.interval_days, c.reps, c.lapses, c.suspended_at, c.removed_at, c.segment_id, c.pinned,
  c.added_from, c.source_id, c.deck_id, c.meaning, c.note`;

/** Leaves out the cards of a source that the reader paused, when they want them to wait too. The ones that they put in
 * another deck go on. */
export const isNotPaused = ({ options }: Pick<StudySettings, 'options'>): string =>
  options.pausedWait
    ? `NOT EXISTS (SELECT 1 FROM "StudySource" s
        WHERE s.id = c.source_id AND NOT s.active AND s.deck_id = c.deck_id AND s.removed_at IS NULL)`
    : 'TRUE';

/** The cards of reader `$1` that come up by themselves: not the paused or removed ones, those, nor the words that are asked
 * in the deck of their Anki. */
export const comesUp = (settings: Pick<StudySettings, 'options'>): string =>
  `c.suspended_at IS NULL AND c.removed_at IS NULL AND ${isNotPaused(settings)} AND NOT ${askedInAnki()}`;

/** `$2` are the words the reader said they know. That pauses the card, but to them it is known, not paused. */
export const KNOWN_SQL = 'c.suspended_at IS NOT NULL AND c.word_id = ANY($2::int[])';
/** The words that keep slipping away, by as many failures as the reader said. The list is there for whoever wants no
 * help with them too. A paused one is still one of them: that is what `slipPause` does with it. */
export const slippingSql = ({ options }: Pick<StudySettings, 'options'>): string =>
  `(c.lapses >= ${options.slipAt || STRUGGLING_LAPSES} AND c.removed_at IS NULL)`;
/** The leeches, the same ones wherever they are listed: a word the reader said they know is not one. */
export const leechSql = (settings: Pick<StudySettings, 'options'>): string =>
  `(${slippingSql(settings)} AND (${KNOWN_SQL}) IS NOT TRUE)`;

export const keyOfRow = (row: Pick<StudyCardRow, 'word_id' | 'reading' | 'kind'>): string =>
  studyCardKey(row.word_id, row.reading, KINDS[row.kind] ?? 'reading');

export function scheduleOfRow(
  row: Pick<
    StudyCardRow,
    | 'state'
    | 'step'
    | 'stability'
    | 'difficulty'
    | 'stability_slow'
    | 'stability_fast'
    | 'due_at'
    | 'last_review_at'
    | 'interval_days'
    | 'reps'
    | 'lapses'
  >,
): StudySchedule {
  const { stability_slow: slow, stability_fast: fast } = row;
  return {
    state: stateName(row.state),
    step: row.step,
    stability: row.stability,
    difficulty: row.difficulty,
    ...(slow !== null && fast !== null ? { traces: { slow, fast } } : {}),
    dueAt: row.due_at.getTime(),
    lastReviewAt: row.last_review_at?.getTime() ?? null,
    intervalDays: row.interval_days,
    reps: row.reps,
    lapses: row.lapses,
  };
}

/** With a card as `c`: it was taken out and is in no deck that there is. It says nothing of its word any more, and any
 * deck can give it. One that was taken out of a deck says no to the word for as long as that deck is there. */
export const isFree = (card: 'c' | 'e' = 'c'): string => `(${card}.removed_at IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "StudyDeck" d WHERE d.id = ${card}.deck_id AND d.removed_at IS NULL))`;

export interface FoundCard extends StudyCardRow {
  /** See `isFree`. */
  free: boolean;
  /** An import brought it, and the reader has written nothing on it since. */
  brought: boolean;
}

export const FOUND_COLUMNS = `${CARD_COLUMNS}, ${isFree()} AS free, c.batch_id IS NOT NULL AS brought`;

/** The cards with these keys that exist, removed ones included. */
export async function loadCardsByKey(db: Db, userId: number, keys: readonly string[]): Promise<Map<string, FoundCard>> {
  const parsed = keys.flatMap((key) => parseStudyCardKey(key) ?? []);
  if (parsed.length === 0) return new Map();
  const rows: FoundCard[] = await db.query(
    `SELECT ${FOUND_COLUMNS}
       FROM unnest($2::int[], $3::text[], $4::smallint[]) AS k(word_id, reading, kind)
       JOIN "StudyCard" c ON c.user_id = $1 AND c.word_id = k.word_id AND c.reading = k.reading AND c.kind = k.kind`,
    [userId, parsed.map((k) => k.wordId), parsed.map((k) => k.reading), parsed.map((k) => kindCode(k.kind))],
  );
  return new Map(rows.map((row) => [keyOfRow(row), row]));
}

/** What the cards of a word say of it: the reader took it out, they have begun with it, it comes back after days, or
 * after weeks. */
export type OnCard = 'out' | 'begun' | 'young' | 'mature';

/** The words that no source has to give, because of a card of the reader, and the last answer to each one that they read. */
export async function wordsOnCards(
  db: Db,
  userId: number,
): Promise<{ reading: Map<number, OnCard>; writing: Map<number, OnCard>; answeredAt: Map<number, number> }> {
  const rows: Array<{ word_id: number; writing: boolean; says: OnCard; at: Date | null }> = await db.query(
    `SELECT word_id, (kind=2 AND word_id>0) AS writing, CASE WHEN bool_or(removed_at IS NULL AND state = 2 AND interval_days >= ${KNOWN_INTERVAL_DAYS}) THEN 'mature'
                          WHEN bool_or(removed_at IS NULL AND state >= 2) THEN 'young'
                          WHEN bool_or(removed_at IS NULL) THEN 'begun' ELSE 'out' END AS says, max(last_review_at) AS at
       FROM "StudyCard" c WHERE user_id = $1 AND NOT ${isFree()} GROUP BY word_id, (kind=2 AND word_id>0)`,
    [userId],
  );
  const result = { reading: new Map<number, OnCard>(), writing: new Map<number, OnCard>() };
  const answeredAt = new Map<number, number>();
  for (const { word_id: id, writing, says, at } of rows) {
    result[writing ? 'writing' : 'reading'].set(id, says);
    if (!writing && at) answeredAt.set(id, at.getTime());
  }
  return { ...result, answeredAt };
}

/** Writes back the schedule of cards already in the table. */
export async function saveSchedules(
  db: Db,
  cards: ReadonlyArray<{ id: string; schedule: StudySchedule }>,
): Promise<void> {
  if (cards.length === 0) return;
  const column = <T>(pick: (schedule: StudySchedule) => T) => cards.map((card) => pick(card.schedule));
  await db.query(
    `UPDATE "StudyCard" c
        SET state = v.state, step = v.step, stability = v.stability, difficulty = v.difficulty,
            stability_slow = v.stability_slow, stability_fast = v.stability_fast, due_at = v.due_at,
            last_review_at = v.last_review_at, interval_days = v.interval_days, reps = v.reps, lapses = v.lapses
       FROM unnest($1::bigint[], $2::smallint[], $3::smallint[], $4::float8[], $5::float8[], $6::float8[],
                   $7::float8[], $8::timestamptz[], $9::timestamptz[], $10::int[], $11::int[], $12::int[])
              AS v(id, state, step, stability, difficulty, stability_slow, stability_fast, due_at, last_review_at,
                   interval_days, reps, lapses)
      WHERE c.id = v.id`,
    [
      cards.map((card) => card.id),
      column((s) => stateCode(s.state)),
      column((s) => s.step),
      column((s) => s.stability),
      column((s) => s.difficulty),
      column((s) => s.traces?.slow ?? null),
      column((s) => s.traces?.fast ?? null),
      column((s) => sqlTime(s.dueAt)),
      column((s) => sqlTime(s.lastReviewAt)),
      column((s) => s.intervalDays),
      column((s) => s.reps),
      column((s) => s.lapses),
    ],
  );
}

/** How many times these cards were failed on each study day, from the one of `since` on. Nobody counts them for a reader
 * who does not leave a word for the next day after some. */
export async function loadFailures(db: Db, settings: StudySettings, cardIds: readonly string[], since: number) {
  const times = new Map<string, number>();
  const of = (cardId: string, at: number): number => times.get(`${cardId}:${dayOf(settings, at)}`) ?? 0;
  const add = (cardId: string, at: number) => times.set(`${cardId}:${dayOf(settings, at)}`, of(cardId, at) + 1);
  if (settings.options.failsToday > 0 && cardIds.length > 0) {
    const rows: Array<{ card_id: string; reviewed_at: Date }> = await db.query(
      `SELECT card_id, reviewed_at FROM "StudyReview"
        WHERE card_id = ANY($1::bigint[]) AND reviewed_at >= $2 AND rating = ${RATING_FAILED} AND undone_at IS NULL`,
      [cardIds, startOfDay(settings, dayOf(settings, since))],
    );
    for (const row of rows) add(row.card_id, row.reviewed_at.getTime());
  }
  return { of, add };
}

/** How many reviews wait on each study day from tomorrow on, to place new intervals on quiet days. */
export async function loadDayLoad(
  db: Db,
  userId: number,
  settings: StudySettings,
  days = 400,
): Promise<Map<number, number>> {
  const rows: Array<{ due_at: Date; count: number }> = await db.query(
    `SELECT due_at, count(*)::int AS count
       FROM "StudyCard" c
      WHERE user_id = $1 AND state = 2
        AND due_at > now() AND due_at < now() + make_interval(days => $2) AND ${comesUp(settings)}
      GROUP BY due_at`,
    [userId, days],
  );
  const load = new Map<number, number>();
  for (const row of rows) {
    const day = dayOf(settings, row.due_at.getTime());
    load.set(day, (load.get(day) ?? 0) + row.count);
  }
  return load;
}

export const dayLoadOf =
  (load: ReadonlyMap<number, number>): DayLoad =>
  (day) =>
    load.get(day) ?? 0;

/**
 * The reading a word's card goes under, in hiragana. Without one, or with one the dictionary does not list for the
 * word, it is the reading the word lists show, so a conjugated or mistyped reading never makes a second card. Null for
 * a word the dictionary does not have.
 */
export async function resolveReadings(
  db: Db,
  words: ReadonlyArray<{ wordId: number; reading?: string | null }>,
): Promise<Array<string | null>> {
  if (words.length === 0) return [];
  const targets = [...new Set(words.map((word) => word.wordId))];
  const ids = targets.filter((id) => id > 0);
  const kanji: Array<{ character: string }> =
    targets.length === ids.length
      ? []
      : await db.query('SELECT character FROM dict.kanji WHERE character = ANY($1::text[])', [
          targets.filter((id) => isCharacterTarget(id) && !isKanaTarget(id)).map(targetCharacter),
        ]);
  // One after the other: inside a transaction there is a single connection.
  const summaries = await wordSummaries(db, ids, 'en');
  const forms: Array<{ word_id: number; text: string }> = words.some((word) => word.wordId > 0 && word.reading)
    ? await db.query(`SELECT word_id, text FROM dict.form WHERE word_id = ANY($1::int[]) AND kana AND active`, [ids])
    : [];
  const usual = new Map(summaries.map((word) => [word.id, toHiragana(word.reading ?? word.headword)]));
  for (const { character } of kanji) {
    usual.set(kanjiTarget(character, 'writing'), character);
    usual.set(kanjiTarget(character, 'recognition'), character);
  }
  // A kana is its own reading, whatever the dictionary has.
  for (const id of targets) if (isKanaTarget(id)) usual.set(id, targetCharacter(id));
  const listed = new Set(forms.map((form) => `${form.word_id}:${toHiragana(form.text)}`));
  return words.map(({ wordId, reading }) => {
    const normal = reading ? toHiragana(reading.normalize('NFKC').trim()) : null;
    return normal && listed.has(`${wordId}:${normal}`) ? normal : (usual.get(wordId) ?? null);
  });
}

export interface StudiedWord extends Pick<StudyCardRow, 'state' | 'due_at' | 'suspended_at' | 'source_id'> {
  /** Of its card here, or `anki:` and the number of the one in a deck of their Anki, whose `source_id` is below zero. */
  key: string;
  /** The name of its deck. */
  deck: string | null;
}

/** Which of these words the reader already has a card for, by word: the one that is asked. With one card per reading, one
 * that comes up goes before a paused one. */
export async function studiedWords(
  db: Db,
  userId: number,
  wordIds: readonly number[],
): Promise<Map<number, StudiedWord>> {
  const rows: Array<Omit<StudiedWord, 'key'> & Pick<StudyCardRow, 'id' | 'word_id' | 'reading'>> = await db.query(
    `SELECT c.id, c.word_id, c.reading, c.state, c.due_at, c.suspended_at, c.source_id, d.name AS deck FROM (
       SELECT card_id AS id, word_id, reading, state, due_at, NULL::timestamptz AS suspended_at, -deck_id AS source_id,
              (SELECT s.id FROM "StudyDeck" s WHERE s.anki_deck_id = their.deck_id) AS deck_id
         FROM "AnkiEntry" their
        WHERE deck_id IN ${THEIR_DECKS} AND word_id = ANY($2::int[]) AND main AND NOT suspended
       UNION ALL
       SELECT id, word_id, reading, state, due_at, suspended_at, source_id, deck_id FROM "StudyCard" c
        WHERE user_id = $1 AND word_id = ANY($2::int[]) AND kind = 0 AND removed_at IS NULL AND NOT ${askedInAnki()}
     ) c LEFT JOIN "StudyDeck" d ON d.id = c.deck_id
      ORDER BY COALESCE(c.source_id, 0) < 0 DESC, c.suspended_at IS NOT NULL DESC, c.id`,
    [userId, wordIds],
  );
  return new Map(
    rows.map(({ id, word_id, reading, ...card }) => [
      word_id,
      { ...card, key: isAnkiDeck(card.source_id) ? ankiCardKey(id) : studyCardKey(word_id, reading) },
    ]),
  );
}

/** Study days until a card comes back by itself. A new one waits for its turn, unless it was left for tomorrow. */
export function dueIn(
  row: Pick<StudyCardRow, 'state' | 'due_at' | 'suspended_at'> & Partial<Pick<StudyCardRow, 'removed_at'>>,
  settings: StudySettings,
): number | null {
  if (row.suspended_at || row.removed_at) return null;
  const days = Math.max(0, dayOf(settings, row.due_at.getTime()) - todayOf(settings));
  return row.state === 0 && days === 0 ? null : days;
}

/** Where a word comes from, for a card that is created with its first answer. What is gone, or of somebody else, counts as
 * nothing. */
export interface GivenBy {
  /** The deck it goes in. Without it, the one of its source. */
  deckId?: number | null;
  /** The source of theirs that gave it. */
  sourceId?: number | null;
}

export interface NewCard extends GivenBy {
  wordId: number;
  reading: string;
  kind?: StudyKind;
  origin: StudyOrigin;
  segmentId?: number | null;
}

/**
 * Creates the cards that do not exist and brings back the ones the reader had removed or paused, to the deck they were in
 * while it is there, or with `moves` to the one that is asked for. Returns every key asked for with whether it was not
 * coming up before.
 */
export async function addCards(
  db: Db,
  userId: number,
  cards: readonly NewCard[],
  { moves = false } = {},
): Promise<Array<{ key: string; added: boolean }>> {
  const unique = new Map<string, NewCard>();
  for (const card of cards) {
    const key = studyCardKey(card.wordId, card.reading, card.kind);
    if (!unique.has(key)) unique.set(key, card);
  }
  if (unique.size === 0) return [];
  const list = [...unique.values()];
  const rows: Array<{ word_id: number; reading: string; kind: number }> = await db.query(
    `INSERT INTO "StudyCard" AS c
       (user_id, word_id, reading, kind, added_from, segment_id, source_id, deck_id, created_at)
     SELECT $1, v.word_id, v.reading, v.kind, v.added_from, v.segment_id, s.id, d.id,
            now() + v.n * interval '1 microsecond'
       FROM unnest($2::int[], $3::text[], $4::smallint[], $5::text[], $6::int[], $7::int[], $8::int[]) WITH ORDINALITY
              AS v(word_id, reading, kind, added_from, segment_id, source_id, deck_id, n)
       LEFT JOIN "StudySource" s ON s.id = v.source_id AND s.user_id = $1
       LEFT JOIN "StudyDeck" d ON d.id = COALESCE(v.deck_id, s.deck_id) AND d.user_id = $1 AND d.removed_at IS NULL
      ORDER BY v.n
     ON CONFLICT (user_id, word_id, reading, kind) DO UPDATE
        SET removed_at = NULL, suspended_at = NULL, source_id = COALESCE(EXCLUDED.source_id, c.source_id),
            deck_id = CASE WHEN $9 OR NOT EXISTS (SELECT 1 FROM "StudyDeck" d WHERE d.id = c.deck_id AND d.removed_at IS NULL)
                           THEN COALESCE(EXCLUDED.deck_id, c.deck_id) ELSE c.deck_id END,
            segment_id = CASE WHEN c.pinned THEN c.segment_id ELSE COALESCE(EXCLUDED.segment_id, c.segment_id) END
      WHERE c.removed_at IS NOT NULL OR c.suspended_at IS NOT NULL
     RETURNING c.word_id, c.reading, c.kind`,
    [
      userId,
      list.map((card) => card.wordId),
      list.map((card) => card.reading),
      list.map((card) => kindCode(card.kind ?? 'reading')),
      list.map((card) => card.origin),
      list.map((card) => card.segmentId ?? null),
      list.map((card) => card.sourceId ?? null),
      list.map((card) => card.deckId ?? null),
      moves,
    ],
  );
  const added = new Set(rows.map(keyOfRow));
  return [...unique.keys()].map((key) => ({ key, added: added.has(key) }));
}

/** Creates the cards of words that a list was showing and are not among these `cards`, and puts them there. */
export async function createMissing(
  db: Db,
  userId: number,
  given: ReadonlyMap<string, GivenBy>,
  cards: Map<string, FoundCard>,
): Promise<void> {
  const parsed = [...given].flatMap(([key, by]) => {
    const word = cards.has(key) ? null : parseStudyCardKey(key);
    return word ? [{ ...word, ...by }] : [];
  });
  if (parsed.length === 0) return;
  const readings = await resolveReadings(db, parsed);
  const valid = parsed.flatMap((card, i): NewCard[] =>
    readings[i] === card.reading ? [{ ...card, origin: 'list' }] : [],
  );
  const added = await addCards(db, userId, valid);
  for (const [key, row] of await loadCardsByKey(
    db,
    userId,
    added.map((card) => card.key),
  ))
    cards.set(key, row);
}
