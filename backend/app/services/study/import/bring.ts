import { setImmediate } from 'node:timers/promises';
import type { DataSource, EntityManager } from 'typeorm';
import {
  noteCard,
  noteTarget,
  parseStudyCardKey,
  studyCardKey,
  type StudyRules,
  type StudySchedule,
} from '@brigadasos/nadeshiko-shared/study';
import { studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import type { ImportedCard, ImportedLook, ImportFound, ImportSource } from '@brigadasos/nadeshiko-shared/studyImport';
import type { WordAttributionLookup } from '@app/services/search/segmentDocument/wordAttribution';
import { recomputeUserVocabulary } from '@app/services/vocabulary/repository';
import { VOCAB_STATE } from '@app/services/vocabulary/types';
import { wordsSaid } from '../actions';
import {
  CARD_COLUMNS,
  FOUND_COLUMNS,
  type FoundCard as CardHere,
  keyOfRow,
  kindCode,
  loadCardsByKey,
  saveSchedules,
  scheduleOfRow,
  type StudyCardRow,
} from '../cards';
import { changeStudy, type Db } from '../db';
import { type ByDeck, byDeck, type DeckRow, insertDeck, loadDecks } from '../decks';
import { bringScenes, comingScenes, countComing } from '../own/bring';
import { bringLooks, cardsOfNotes, clearLooks, countLookFiles, loadTitles, placeOfLook } from '../own/looks';
import { originCode } from '../reviews';
import { loadStudySettings, todayOf, type StudySettings } from '../settings';
import { sceneCounts } from '../sources';
import { countedAs } from '../spokenWords';
import { takeImport, type ImportJob } from './batches';
import { type CardTexts, countChanged, fillCards, textsWith } from './fill';
import { addLateRows, fillRows, leaveAnki } from './keep';
import { historyOf, joinHistories, keepDate, type AddedEvent, type JoinedEvent, type StoredEvent } from './plan';
import { bringSettings } from './settings';
import { bringWords, type SaidWord } from './vocabulary';
import { findWords } from './words';
import { segmentIdsOf } from '../scenes';

/**
 * The two jobs of an import. Checking works out everything that bringing the cards in would do, and writes nothing of
 * it. Bringing them in goes a hundred cards at a time, each lot in its own transaction with its rows of the file, so
 * the reader can study meanwhile and a job that dies goes on where it was.
 */

/** Cards read at a time to find their words. */
const PAGE_CARDS = 500;
/** Cards, or answers when they have many, that come in together. A word with more cards than that has ten times it. */
const STEP_CARDS = 100;
const STEP_ANSWERS = 4_000;
const MAX_EXAMPLES = 50;

interface WaitingCard {
  n: number;
  answers: number;
}

interface SortedCards {
  /** The cards of the file for each card here, by its key and in the order of the file. */
  cards: Map<string, WaitingCard[]>;
  /** Words the reader only said something about. */
  said: Map<number, SaidWord>;
  left: Pick<ImportFound, 'unknown' | 'ambiguous' | 'examples'>;
}

/** The key of a card that is of no word, or of one that is here on another card. */
const keyOfLook = ({ note, ord }: ImportedLook): string => studyCardKey(noteTarget(note), noteCard(note, ord), 'card');

/** Finds the word of every card that waits. One that is to look as it did comes in any case, by itself: also when another
 * one before it in the file is the card of its word. */
async function sortCards(db: Db, job: ImportJob, lookup: WordAttributionLookup): Promise<SortedCards> {
  const sorted: SortedCards = {
    cards: new Map(),
    said: new Map(),
    left: { unknown: 0, ambiguous: 0, examples: [] },
  };
  let after = -1;
  for (;;) {
    const page: Array<{ n: number; card: ImportedCard; answers: number }> = await db.query(
      `SELECT n, data - 'reviews' AS card, jsonb_array_length(data->'reviews') AS answers
         FROM "StudyImportRow" WHERE batch_id = $1 AND n > $2 ORDER BY n LIMIT $3`,
      [job.id, after, PAGE_CARDS],
    );
    const last = page.at(-1);
    if (!last) return sorted;
    after = last.n;
    const found = await findWords(
      db,
      job.user_id,
      page.map((row) => row.card),
      lookup,
    );
    for (const [i, { n, card, answers }] of page.entries()) {
      const its = found[i] ?? 'unknown';
      const isAlone = typeof its === 'string' || (!card.key && sorted.cards.has(its.key));
      const word = card.look && isAlone ? { wordId: noteTarget(card.look.note), key: keyOfLook(card.look) } : its;
      if (typeof word === 'string') {
        sorted.left[word] += 1;
        const example = { word: card.word, reading: card.reading ?? null, why: word };
        if (sorted.left.examples.length < MAX_EXAMPLES) sorted.left.examples.push(example);
      } else if (card.state === 'known' || card.state === 'ignored') {
        const known = card.state === 'known' || sorted.said.get(word.wordId)?.known === true;
        sorted.said.set(word.wordId, { known, at: card.addedAt ?? Date.now() });
      } else {
        const cards = sorted.cards.get(word.key);
        if (cards) cards.push({ n, answers });
        else sorted.cards.set(word.key, [{ n, answers }]);
      }
    }
  }
}

/** The rows of the file to bring in together, by key. */
type Step = Map<string, number[]>;

/** All the cards of a word go in the same step, unless there are so many that something is wrong with the file. */
function* stepsOf(cards: SortedCards['cards']): Generator<Step> {
  let step: Step = new Map();
  let [count, answers] = [0, 0];
  for (const [key, waiting] of cards) {
    for (const card of waiting) {
      const room = step.has(key) ? 10 : 1;
      if (count >= STEP_CARDS * room || answers >= STEP_ANSWERS * room) {
        yield step;
        step = new Map();
        [count, answers] = [0, 0];
      }
      step.set(key, [...(step.get(key) ?? []), card.n]);
      count += 1;
      answers += card.answers;
    }
  }
  if (step.size > 0) yield step;
}

/** A card on its way in, with the word it was found to be. */
interface FoundCard {
  n: number;
  key: string;
  card: ImportedCard;
}

interface FileCard extends FoundCard {
  history: JoinedEvent[];
}

/** What the cards of a word that come in do to the one here. */
interface CardPlan {
  /** Its place in the file. */
  n: number;
  key: string;
  /** The card here, when there is one already. */
  row: CardHere | undefined;
  cards: ImportedCard[];
  added: AddedEvent[];
  schedule: StudySchedule;
}

/** What the reader has already of some cards of the file. */
interface Here {
  /** The card of each, by its place in the file. */
  cards: Map<number, CardHere>;
  /** The card that each of their answers is on. */
  cardOf: Map<string, string>;
}

/**
 * The card here of each of these: the one that has its answers from an earlier import, which the reader may have moved
 * to another word since, or else the one of its word.
 */
async function cardsHere(db: Db, userId: number, files: readonly FileCard[]): Promise<Here> {
  const byKey = await loadCardsByKey(
    db,
    userId,
    files.map((file) => file.key),
  );
  const answers: Array<{ client_id: string; card_id: string }> = await db.query(
    `SELECT client_id, card_id FROM "StudyReview" WHERE user_id = $1 AND client_id = ANY($2::uuid[])`,
    [userId, files.flatMap((file) => file.history.map((event) => event.id))],
  );
  const cardOf = new Map(answers.map((answer) => [answer.client_id, answer.card_id]));
  const byId = new Map([...byKey.values()].map((row): [string, CardHere] => [row.id, row]));
  const others = [...new Set(cardOf.values())].filter((id) => !byId.has(id));
  if (others.length > 0) {
    const rows: CardHere[] = await db.query(
      `SELECT ${FOUND_COLUMNS} FROM "StudyCard" c WHERE c.id = ANY($1::bigint[])`,
      [others],
    );
    for (const row of rows) byId.set(row.id, row);
  }
  const cards = new Map<number, CardHere>();
  const movedFrom = new Map<string, CardHere>();
  for (const { n, key, history } of files) {
    const known = history.find((event) => cardOf.has(event.id));
    const row = known && byId.get(cardOf.get(known.id) ?? '');
    if (!row) continue;
    cards.set(n, row);
    movedFrom.set(key, row);
  }
  // One that had no answers then goes with the other cards of its word.
  for (const { n, key } of files) {
    const row = cards.get(n) ?? byKey.get(key) ?? movedFrom.get(key);
    if (row) cards.set(n, row);
  }
  return { cards, cardOf };
}

async function historiesHere(db: Db, cards: readonly StudyCardRow[]): Promise<Map<string, StoredEvent[]>> {
  const histories = new Map<string, StoredEvent[]>(cards.map((card) => [card.id, []]));
  if (cards.length === 0) return histories;
  const rows: Array<{
    card_id: string;
    client_id: string;
    reviewed_at: Date;
    rating: number;
    interval: number;
    undone: boolean;
  }> = await db.query(
    `SELECT card_id, client_id, reviewed_at, rating, interval, undone_at IS NOT NULL AS undone
       FROM "StudyReview" WHERE card_id = ANY($1::bigint[]) ORDER BY card_id, reviewed_at, client_id`,
    [cards.map((card) => card.id)],
  );
  for (const { card_id, client_id, reviewed_at, rating, interval, undone } of rows) {
    histories.get(card_id)?.push({ id: client_id, at: reviewed_at.getTime(), rating, interval, undone });
  }
  return histories;
}

/**
 * Which card here is each one that is to look as it did. The one that it was in an earlier import goes on being it, wherever
 * the reader has it now, or the one that has its answers. If there is none, it is the card of its word, when that one is of
 * the deck where these go and does not look like another note already. The card that another deck has for the word is not
 * this one, as in Anki: a deck comes whole, and takes nothing from the others.
 */
async function placeLooks(
  db: Db,
  userId: number,
  found: readonly FoundCard[],
  rules: StudyRules,
  deckOf: (cards: readonly ImportedCard[]) => number | null,
): Promise<FoundCard[]> {
  const looks = found.flatMap(({ key, card }) => (card.look && !card.key ? [{ key, card, look: card.look }] : []));
  if (looks.length === 0) return [...found];
  const now = Date.now();
  const answersOf = (key: string, card: ImportedCard) => historyOf(key, card, rules, now).map(({ id }) => id);
  const before = await cardsOfNotes(
    db,
    userId,
    looks.map(({ look }) => look.note),
  );
  const words = await loadCardsByKey(
    db,
    userId,
    looks.map(({ key }) => key),
  );
  const dressed = await loadTitles(
    db,
    [...words.values()].map(({ id }) => id),
  );
  const answers: Array<{ id: string }> = await db.query(
    `SELECT client_id AS id FROM "StudyReview" WHERE user_id = $1 AND client_id = ANY($2::uuid[])`,
    [userId, looks.flatMap(({ key, card }) => answersOf(key, card))],
  );
  const answered = new Set(answers.map(({ id }) => id));
  return found.map((one) => {
    const { key, card } = one;
    if (!card.look || card.key) return one;
    const was = before.get(placeOfLook(card.look));
    if (was) return { ...one, key: was };
    const row = words.get(key);
    if (!row || row.free || answersOf(key, card).some((id) => answered.has(id))) return one;
    const isIts = row.deck_id !== null && row.deck_id === deckOf([card]) && !dressed.has(row.id);
    return isIts ? one : { ...one, key: keyOfLook(card.look) };
  });
}

/** Works out what these cards of the file would do. A word that the reader took out, and stays out, has no part in it. */
async function planStep(db: Db, job: ImportJob, step: Step, settings: StudySettings): Promise<CardPlan[]> {
  const decks = await loadDecks(db, job.user_id);
  const named = byName(decks);
  const rows: Array<{ n: number; data: ImportedCard }> = await db.query(
    `SELECT n, data FROM "StudyImportRow" WHERE batch_id = $1 AND n = ANY($2::int[])`,
    [job.id, [...step.values()].flat()],
  );
  const data = new Map(rows.map((row) => [row.n, row.data]));
  const found = [...step].flatMap(([key, numbers]) =>
    numbers.flatMap((n): FoundCard[] => {
      const card = data.get(n);
      return card ? [{ n, key, card }] : [];
    }),
  );
  const deckOf = (cards: readonly ImportedCard[]) => job.summary.into ?? named.get(deckNameOf(job, cards)) ?? null;
  const by = byDeck(settings, decks);
  const placed = await placeLooks(db, job.user_id, found, by.rulesOf(null), deckOf);
  const plans = await planCards(db, job.user_id, placed, by, deckOf);
  return plans.filter((plan) => !plan.row || isHere(plan) || comesBack(plan, job));
}

/** Works out what these cards would do to the ones here, by the rules of the deck that each one is in, or that `deckOf`
 * says for one that is not here yet. */
export async function planCards(
  db: Db,
  userId: number,
  found: readonly FoundCard[],
  { rulesOf }: Pick<ByDeck, 'rulesOf'>,
  deckOf: (cards: readonly ImportedCard[]) => number | null = () => null,
): Promise<CardPlan[]> {
  const now = Date.now();
  // Days are the same in all the decks.
  const usual = rulesOf(null);
  const files = found.map((card): FileCard => ({ ...card, history: historyOf(card.key, card.card, usual, now) }));
  const here = await cardsHere(db, userId, files);
  const histories = await historiesHere(db, [...new Set(here.cards.values())]);
  const words = new Map<string, FileCard[]>();
  for (const file of files) {
    const row = here.cards.get(file.n);
    const key = row ? keyOfRow(row) : file.key;
    words.set(key, [...(words.get(key) ?? []), file]);
  }
  const plans: CardPlan[] = [];
  for (const [key, group] of words) {
    const row = group.map((file) => here.cards.get(file.n)).find((card) => card !== undefined);
    // An answer that is on another card stays there.
    const isFree = ({ id }: JoinedEvent) => !here.cardOf.has(id) || here.cardOf.get(id) === row?.id;
    const coming = group.map((file) => file.history.filter(isFree));
    const cards = group.map((file) => file.card);
    const rules = rulesOf(row ? row.deck_id : deckOf(cards));
    const { added, schedule } = joinHistories(key, row ? (histories.get(row.id) ?? []) : [], coming, rules, now);
    const n = Math.min(...group.map((file) => file.n));
    plans.push({ n, key, row, cards, added, schedule: row ? keepDate(row, schedule) : schedule });
    // Hundreds of histories are gone through at once: the other requests get a turn after each.
    await setImmediate();
  }
  return plans;
}

const isHere = ({ row }: CardPlan): boolean => row?.removed_at === null;

/** Whether a card that was deleted comes back: when its deck is gone too, with new answers, because a backup is there to
 * restore it, or with the deck of their Anki where it still was. */
const comesBack = ({ row, cards, added }: CardPlan, { summary }: Pick<ImportJob, 'summary'>): boolean =>
  row?.free === true ||
  added.length > 0 ||
  summary.leaves !== undefined ||
  cards.some((card) => card.key !== undefined);

/** The first of the cards of a word that has this. */
const firstOf = <T>(cards: readonly ImportedCard[], pick: (card: ImportedCard) => T | undefined): T | null =>
  cards.map(pick).find((value) => value !== undefined) ?? null;

/** Whether what a card has is of a deck that is gone: what the one that brings it now has takes its place. A backup, or a
 * deck whose notes come later, takes nothing away. */
const isOver = ({ row }: CardPlan, { summary }: Pick<ImportJob, 'summary'>): boolean =>
  row?.free === true && summary.source !== 'nadeshiko' && summary.leaves === undefined;

/** What the card of a word says once it is in. Of a deck that is gone, only what the reader wrote stays. */
const textsOf = (plan: CardPlan, job: Pick<ImportJob, 'summary'>): CardTexts =>
  textsWith(isOver(plan, job) && plan.row?.brought ? undefined : plan.row, plan.cards);

/** How the card of a plan looks from now on. */
const lookOf = ({ cards }: CardPlan): ImportedLook | null => firstOf(cards, (card) => card.look);

const scenesOf = (db: Db, job: Pick<ImportJob, 'summary'>, plans: readonly CardPlan[]) =>
  comingScenes(
    db,
    plans.map((plan) => ({ ...plan, isOver: isOver(plan, job) })),
  );

/** Looks at the cards of an import and says what bringing them in would do. */
export async function checkImport(
  dataSource: DataSource,
  importId: string,
  lookup: WordAttributionLookup,
): Promise<void> {
  const job = await takeImport(dataSource, importId, 'checking');
  if (!job) return;
  const stored = await loadStudySettings(dataSource, job.user_id);
  const settings = stored.started ? stored : { ...stored, timeZone: job.summary.timeZone ?? stored.timeZone };
  const { cards, said, left } = await sortCards(dataSource, job, lookup);

  const tomorrow = studyDayStart(todayOf(settings) + 1, settings.timeZone, settings.dayStartHour);
  const waits = ({ state, dueAt }: StudySchedule) => state !== 'new' && dueAt < tomorrow;
  const [waiting]: Array<{ due: number }> = await dataSource.query(
    `SELECT count(*)::int AS due FROM "StudyCard"
      WHERE user_id = $1 AND state > 0 AND suspended_at IS NULL AND removed_at IS NULL AND due_at < $2`,
    [job.user_id, new Date(tomorrow).toISOString()],
  );
  const found = {
    ...{ words: 0, merged: 0, reviews: 0, vocabulary: said.size, paused: 0, due: waiting?.due ?? 0 },
    ...{ pictures: 0, sounds: 0, bytes: 0, scenes: 0, notes: 0, back: 0, texts: 0 },
    ...left,
  };
  const knownMarks = new Set(await wordsSaid(dataSource, job.user_id, VOCAB_STATE.KNOWN));
  const unmarked = new Set<number>();
  let looks = 0;
  const addFiles = ({ pictures, sounds, bytes }: ReturnType<typeof countComing>) => {
    found.pictures += pictures;
    found.sounds += sounds;
    found.bytes += bytes;
  };
  // Of the ones that are to look as they did, these are all that they need.
  addFiles(await countLookFiles(dataSource, importId));
  const scenes = await sceneCounts();
  const hasScenes = (key: string) => countedAs(parseStudyCardKey(key)?.wordId ?? 0).some((id) => scenes.has(id));
  let done = 0;
  for (const step of stepsOf(cards)) {
    const plans = await planStep(dataSource, job, step, settings);
    const adapted = plans.filter((plan) => !lookOf(plan));
    addFiles(countComing((await scenesOf(dataSource, job, adapted)).values()));
    looks += plans.length - adapted.length;
    for (const plan of plans) {
      const { row, added, schedule } = plan;
      const paused = row ? row.suspended_at !== null : isPaused(plan);
      const parsed = parseStudyCardKey(plan.key);
      if (!paused && parsed?.kind === 'reading' && parsed.wordId > 0 && knownMarks.has(parsed.wordId)) {
        unmarked.add(parsed.wordId);
      }
      const counts = (of: StudySchedule) => Number(!paused && waits(of));
      found.reviews += added.filter((event) => event.rating > 0).length;
      found.due += counts(schedule);
      if (row?.removed_at === null) {
        found.merged += 1;
        found.texts += countChanged(row, textsOf(plan, job));
        found.due -= counts(scheduleOfRow(row));
        continue;
      }
      // One that comes back without having been begun is as new as the ones that never were here.
      const isNew = !row || row.state === 0;
      if (isNew) found.words += 1;
      else found.back += 1;
      if (isNew && hasScenes(plan.key)) found.scenes += 1;
      if (textsOf(plan, job).note) found.notes += 1;
      if (paused) found.paused += 1;
    }
    done += step.size;
    if (!(await takeImport(dataSource, importId, 'checking', { progress: done / cards.size }))) return;
  }
  await dataSource.query(
    `UPDATE "StudyBatch" SET status = 'ready', summary = summary || $2::jsonb, updated_at = now()
      WHERE id = $1 AND status = 'checking'`,
    [
      importId,
      JSON.stringify({
        found: { ...found, ...(looks > 0 ? { looks } : {}), ...(unmarked.size > 0 ? { unmarked: unmarked.size } : {}) },
      }),
    ],
  );
}

/** A word that was paused in only some of its cards was still being asked. */
const isPaused = ({ cards }: CardPlan): boolean => cards.every((card) => card.paused === true);

/** The deck for the cards of each app that do not say one. */
const DECK_OF: Record<ImportSource, string> = {
  anki: 'Anki',
  jiten: 'Jiten',
  jpdb: 'jpdb',
  nadeshiko: 'My words',
};

/** The name of the deck that the cards of a word had there. */
const deckNameOf = ({ summary }: Pick<ImportJob, 'summary'>, cards: readonly ImportedCard[]): string =>
  firstOf(cards, (card) => card.deck) ?? summary.deck ?? DECK_OF[summary.source];

/** Of two decks with the same name, the one that is shown first. */
const byName = (decks: readonly DeckRow[]): Map<string, number> =>
  new Map(decks.toReversed().map(({ name, id }) => [name, id]));

/** Where each card goes: in the deck with the name it had there, which is made when there is none here, or all of them in
 * the one that the import says. */
async function decksFor(
  db: Db,
  job: ImportJob,
  plans: readonly CardPlan[],
): Promise<(plan: CardPlan) => number | null> {
  const { id, user_id: userId } = job;
  const { into } = job.summary;
  if (into !== undefined) return () => into;
  const nameOf = ({ cards }: CardPlan) => deckNameOf(job, cards);
  const decks = byName(await loadDecks(db, userId));
  const made: number[] = [];
  for (const name of new Set(plans.map(nameOf))) {
    if (decks.has(name)) continue;
    const deckId = await insertDeck(db, userId, { name });
    decks.set(name, deckId);
    made.push(deckId);
  }
  if (made.length > 0) {
    await db.query(
      `UPDATE "StudyBatch" SET before = jsonb_set(before, '{decks}', COALESCE(before->'decks', '[]') || $2::jsonb)
        WHERE id = $1`,
      [id, JSON.stringify(made)],
    );
  }
  return (plan) => decks.get(nameOf(plan)) ?? null;
}

/** The ones that do not say when they were added keep the order of the file, which is the one new words come in. */
async function createCards(
  db: Db,
  job: ImportJob,
  plans: readonly CardPlan[],
  segments: ReadonlyMap<string, number>,
  deckOf: (plan: CardPlan) => number | null,
): Promise<StudyCardRow[]> {
  const parts = plans.flatMap((plan) => {
    const word = parseStudyCardKey(plan.key);
    return word ? [{ ...plan, ...textsOf(plan, job), word, deck: deckOf(plan) }] : [];
  });
  if (parts.length === 0) return [];
  const from = job.summary.source === 'anki' ? 'anki' : 'import';
  return db.query(
    `INSERT INTO "StudyCard" AS c (user_id, batch_id, word_id, reading, kind, added_from, segment_id, pinned, meaning,
                                   note, deck_id, suspended_at, created_at)
     SELECT $1, $2, v.word_id, v.reading, v.kind, v.added_from, v.segment_id, v.pinned, v.meaning, v.note, v.deck_id,
            CASE WHEN v.paused THEN now() END,
            COALESCE(v.created_at, $3::timestamptz + v.n * interval '1 microsecond')
       FROM unnest($4::int[], $5::text[], $6::smallint[], $7::text[], $8::int[], $9::boolean[], $10::text[], $11::text[],
                   $12::boolean[], $13::timestamptz[], $14::int[], $15::int[])
              AS v(word_id, reading, kind, added_from, segment_id, pinned, meaning, note, paused, created_at, n, deck_id)
     RETURNING ${CARD_COLUMNS}`,
    [
      job.user_id,
      job.id,
      job.created_at.toISOString(),
      parts.map(({ word }) => word.wordId),
      parts.map(({ word }) => word.reading),
      parts.map(({ word }) => kindCode(word.kind)),
      parts.map(({ cards }) => firstOf(cards, (card) => card.addedFrom) ?? from),
      parts.map(({ cards }) => segments.get(firstOf(cards, (card) => card.segment) ?? '') ?? null),
      parts.map(({ cards }) => firstOf(cards, (card) => card.pinned) ?? false),
      parts.map(({ meaning }) => meaning),
      parts.map(({ note }) => note),
      parts.map(isPaused),
      parts.map(({ cards }) => {
        const added = cards.flatMap((card) => card.addedAt ?? []);
        return added.length > 0 ? new Date(Math.min(...added)).toISOString() : null;
      }),
      parts.map(({ n }) => n),
      parts.map(({ deck }) => deck),
    ],
  );
}

/** Writes answers down, for an import to be able to take them back when they come with one. */
export async function insertAnswers(
  db: Db,
  { user_id, id }: { user_id: number; id: string | null },
  answers: ReadonlyArray<AddedEvent & { cardId: string }>,
  segments: ReadonlyMap<string, number>,
): Promise<void> {
  if (answers.length === 0) return;
  await db.query(
    `INSERT INTO "StudyReview" (user_id, batch_id, client_id, card_id, reviewed_at, interval, duration_ms, segment_id,
                                rating, state_before, origin)
     SELECT $1, $2, v.* FROM unnest($3::uuid[], $4::bigint[], $5::timestamptz[], $6::int[], $7::int[], $8::int[],
                                    $9::smallint[], $10::smallint[], $11::smallint[]) AS v
     ON CONFLICT (user_id, client_id) DO NOTHING`,
    [
      user_id,
      id,
      answers.map((answer) => answer.id),
      answers.map((answer) => answer.cardId),
      answers.map((answer) => new Date(answer.at).toISOString()),
      answers.map((answer) => answer.interval),
      answers.map((answer) => answer.ms),
      answers.map((answer) => segments.get(answer.segment ?? '') ?? null),
      answers.map((answer) => answer.rating),
      answers.map((answer) => answer.stateBefore),
      answers.map((answer) => originCode(answer.origin)),
    ],
  );
}

/** Brings in some cards. False when there is nothing left to do, because the reader took the import back. */
async function bringStep(db: EntityManager, importId: string, step: Step): Promise<boolean> {
  const job = await takeImport(db, importId, 'applying');
  if (!job) return false;
  const settings = await loadStudySettings(db, job.user_id);
  const plans = await planStep(db, job, step, settings);
  // Only a backup names any.
  const segments = await segmentIdsOf(
    db,
    plans.flatMap(({ cards, added }) => [...cards, ...added].flatMap((scene) => scene.segment ?? [])),
  );
  const deckOf = await decksFor(
    db,
    job,
    plans.filter((plan) => !isHere(plan)),
  );
  const created = await createCards(
    db,
    job,
    plans.filter((plan) => !plan.row),
    segments,
    deckOf,
  );
  const rows = new Map(created.map((row) => [keyOfRow(row), row]));
  for (const { key, row } of plans) if (row) rows.set(key, row);
  await fillCards(
    db,
    job.id,
    plans.flatMap((plan) => {
      const { row } = plan;
      if (!row) return [];
      const [texts, back] = [textsOf(plan, job), !isHere(plan)];
      return back || countChanged(row, texts) > 0 ? [{ row, texts, back, deck: deckOf(plan) }] : [];
    }),
  );
  // Active imported reading cards are studied, so clear any Mastered/Ignored marks and remember them for undo.
  const activeWordIds = [
    ...new Set(
      [...rows.values()]
        .filter((row) => row.kind === 0 && row.word_id > 0 && row.suspended_at === null)
        .flatMap((row) => countedAs(row.word_id)),
    ),
  ];
  if (activeWordIds.length > 0) {
    const cleared: Array<{ word_id: number; state: number; updated_at: string }> = await db.query(
      `WITH d AS (
         DELETE FROM "UserVocabularyMark"
          WHERE user_id = $1 AND word_id = ANY($2::int[]) AND state = ANY($3::smallint[])
          RETURNING word_id, state, updated_at::text AS updated_at
       )
       SELECT word_id, state, updated_at FROM d`,
      [job.user_id, activeWordIds, [VOCAB_STATE.KNOWN, VOCAB_STATE.IGNORED]],
    );
    if (cleared.length > 0) {
      const moves = cleared.map((row) => [row.word_id, row.state, row.updated_at]);
      await db.query(
        `UPDATE "StudyBatch" SET before = jsonb_set(before, '{marks}', COALESCE(before->'marks', '[]') || $2::jsonb)
          WHERE id = $1`,
        [job.id, JSON.stringify(moves)],
      );
    }
  }
  const answered = plans.filter((plan) => plan.added.length > 0);
  await insertAnswers(
    db,
    job,
    answered.flatMap(({ key, added }) => {
      const cardId = rows.get(key)?.id;
      return cardId ? added.map((event) => ({ ...event, cardId })) : [];
    }),
    segments,
  );
  // As `rebuildCards` would leave them by playing every history again.
  await saveSchedules(
    db,
    answered.flatMap(({ key, schedule }) => {
      const id = rows.get(key)?.id;
      return id ? [{ id, schedule }] : [];
    }),
  );
  const scenes = job.summary.withMedia ? await scenesOf(db, job, plans) : new Map();
  await bringScenes(
    db,
    job,
    [...scenes].flatMap(([key, scene]) => {
      const cardId = rows.get(key)?.id;
      return cardId ? [{ cardId, scene }] : [];
    }),
  );
  await bringLooks(
    db,
    job,
    plans.flatMap((plan) => {
      const [cardId, look] = [rows.get(plan.key)?.id, lookOf(plan)];
      return cardId && look ? [{ cardId, look }] : [];
    }),
  );
  await db.query('DELETE FROM "StudyImportRow" WHERE batch_id = $1 AND n = ANY($2::int[])', [
    job.id,
    [...step.values()].flat(),
  ]);
  return true;
}

/** Brings the settings in, before the cards: their dates are counted with them. */
async function settle(db: EntityManager, importId: string): Promise<void> {
  const job = await takeImport(db, importId, 'applying');
  if (!job || job.settled) return;
  const { withSettings, settings, timeZone } = job.summary;
  const moved = await bringSettings(db, job.user_id, withSettings ? settings : null, timeZone);
  await db.query('UPDATE "StudyBatch" SET before = before || $2::jsonb WHERE id = $1', [
    job.id,
    JSON.stringify({ settings: moved }),
  ]);
}

/** The words that only join the vocabulary, and the end. False when there is more to bring: what the reader answered
 * meanwhile, of what is not `tried`. */
async function finish(
  db: EntityManager,
  importId: string,
  said: SortedCards['said'],
  tried: Set<string>,
): Promise<boolean> {
  const job = await takeImport(db, importId, 'applying');
  if (!job) return true;
  const isLeaving = job.summary.leaves !== undefined;
  if (isLeaving && (await addLateRows(db, job, tried))) return false;
  const words = await bringWords(db, job.user_id, job.summary.source, said);
  const left = isLeaving ? await leaveAnki(db, job) : null;
  const [batch]: Array<{ has_marks: boolean }> = await db.query(
    `SELECT jsonb_array_length(COALESCE(before->'marks', '[]')) > 0 AS has_marks FROM "StudyBatch" WHERE id = $1`,
    [job.id],
  );
  if (batch?.has_marks) await recomputeUserVocabulary(db, job.user_id);
  await db.query('DELETE FROM "StudyImportRow" WHERE batch_id = $1', [job.id]);
  // With all these answers, the reader's own weights are worth another look.
  await db.query('UPDATE "StudySettings" SET weights_checked_at = NULL WHERE user_id = $1', [job.user_id]);
  await db.query(`UPDATE "StudyBatch" SET status = 'done', before = before || $2::jsonb WHERE id = $1`, [
    job.id,
    JSON.stringify({ words, ...(left ? { left } : {}) }),
  ]);
  await clearLooks(db, job.user_id);
  return true;
}

/**
 * Brings the cards of an import in, until `until`: the rest is for another job, so that several readers take turns.
 * Returns the reader it was for, and whether it came to the end.
 */
export async function applyImport(
  dataSource: DataSource,
  importId: string,
  lookup: WordAttributionLookup,
  until = Number.POSITIVE_INFINITY,
): Promise<{ userId: number; ended: boolean } | null> {
  const job = await takeImport(dataSource, importId, 'applying');
  if (!job) return null;
  const userId = job.user_id;
  if (!job.settled) await changeStudy(dataSource, userId, (db) => settle(db, importId));
  if (job.summary.leaves !== undefined && !job.summary.filled && !(await fillRows(dataSource, job))) return null;
  const tried = new Set<string>();
  for (;;) {
    const { cards, said } = await sortCards(dataSource, job, lookup);
    for (const step of stepsOf(cards)) {
      if (Date.now() >= until) return { userId, ended: false };
      if (!(await changeStudy(dataSource, userId, (db) => bringStep(db, importId, step)))) return null;
    }
    if (await changeStudy(dataSource, userId, (db) => finish(db, importId, said, tried)))
      return { userId, ended: true };
  }
}
