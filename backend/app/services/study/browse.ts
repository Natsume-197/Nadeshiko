import { escapeLikePattern } from '@lib/utils/escapeLikePattern';
import type { DataSource } from 'typeorm';
import { ankiCardKey, isAnkiDeck } from '@brigadasos/nadeshiko-shared/ankiDeck';
import {
  elapsedBetween,
  isNoteTarget,
  KNOWN_INTERVAL_DAYS,
  parseStudyCardKey,
  recallOf,
  type StudyRules,
  type StudySchedule,
} from '@brigadasos/nadeshiko-shared/study';
import {
  type AnkiCardDetail,
  CARD_FILTERS,
  CARD_MARKS,
  CARD_ORIGINS,
  CARDS_PER_PAGE,
  type CardFilter,
  type CardMark,
  type CardMemory,
  type CardOrigin,
  type CardPage,
  type CardSort,
  type CardStanding,
  type ExportedReview,
  type ListedCard,
  MAX_LISTED_KEYS,
} from '@brigadasos/nadeshiko-shared/studyApi';
import { historyOfCard } from '@app/services/anki/deck/cards';
import { deckRules, loadDecks } from '@app/services/anki/deck/deck';
import { drawCard } from '@app/services/anki/deck/session';
import { wordSummaries, type WordSummary } from '@app/services/dictionary/vocabulary';
import { isKana, isKanji, toHiragana } from '@app/services/parser/combine/kana';
import { VOCAB_STATE } from '@app/services/vocabulary/types';
import { wordsSaid } from './actions';
import {
  CARD_COLUMNS,
  comesUp,
  dueIn,
  isNotPaused,
  keyOfRow,
  kindCode,
  KNOWN_SQL,
  leechSql,
  resolveReadings,
  scheduleOfRow,
  type StudyCardRow,
} from './cards';
import type { Db } from './db';
import { cardHistories } from './export';
import { memoryOfCard } from './memory';
import { loadTitles, TITLE_SQL } from './own/looks';
import { describeOwn, hasOwnScene, loadOwn, type OwnScene } from './own/scenes';
import { countScenes, sceneTitles } from './scenes';
import {
  completeCards,
  describeStudyCards,
  newSlot,
  sceneReader,
  type StudyReader,
  type StudySessionCard,
} from './session';
import { loadByDeck } from './decks';
import { loadStudySettings, startOfDay, type StudySettings, todayOf } from './settings';
import { countedAs } from './spokenWords';
import { browseableCards, cardsInAnki } from './theirAnki';

/** The reader's cards as a list to look through, and one of them with its history. */

export interface CardSearch {
  q: string;
  /** The query in kana, when it was typed in romaji. */
  kana: string | null;
  /** Only the cards of this deck, or those that this source gave. */
  deck: number | null;
  source: number | null;
}

export interface CardListing extends CardSearch {
  filter: CardFilter;
  mark: CardMark | null;
  from: CardOrigin | null;
  sort: CardSort;
  /** The other way round. */
  back: boolean;
}

export interface CardDetail extends Pick<ListedCard, 'standing' | 'slipping' | 'dueIn'> {
  card: StudySessionCard;
  /** Null for a word without a card. */
  addedAt: number | null;
  addedFrom: string | null;
  /** What it had in the app it came from, whether it shows it or not. */
  own: OwnScene | null;
  /** How likely the reader is to remember it today, 0 to 1; null until it comes back in days. */
  recall: number | null;
  /** The same since its first answer. Null for one that has not come out of its first steps. */
  memory: CardMemory | null;
  /** Its place among the new ones of its deck, 1 for the next one. Null once it has begun, or while it waits. */
  position: number | null;
  /** How many scenes say its word. */
  scenes: number;
  /** Oldest first. */
  reviews: ExportedReview[];
}

interface ListedRow extends StudyCardRow {
  standing: CardStanding;
  slipping: boolean;
}

const STANDING_SQL = `CASE
  WHEN c.removed_at IS NOT NULL THEN 'removed'
  WHEN ${KNOWN_SQL} THEN 'known'
  WHEN c.suspended_at IS NOT NULL THEN 'paused'
  WHEN c.state = 0 THEN 'new'
  WHEN c.state <> 2 THEN 'learning'
  WHEN c.interval_days < ${KNOWN_INTERVAL_DAYS} THEN 'young'
  ELSE 'mature' END`;

/** What each order goes by, and whether it begins with the most of it. */
const SORTS: Record<CardSort, { by: string; most?: true }> = {
  due: { by: 'c.due_at' },
  reading: { by: `COALESCE(${TITLE_SQL}, c.reading) COLLATE "ja-x-icu"` },
  reviewed: { by: 'c.last_review_at', most: true },
  added: { by: 'c.created_at', most: true },
  common: { by: '(SELECT f.rank FROM dict.frequency f WHERE f.word_id = c.word_id)' },
  weakest: { by: 'c.stability' },
  hardest: { by: 'c.difficulty', most: true },
  lapses: { by: 'c.lapses', most: true },
};

function orderSql({ sort, back }: Pick<CardListing, 'sort' | 'back'>): string {
  const { by, most = false } = SORTS[sort];
  return [
    'c.whole DESC NULLS LAST',
    // What does not come up by itself goes last: words not started, then paused ones. Of the removed, the latest first.
    ...(sort === 'due' ? ['c.removed_at DESC', 'c.suspended_at IS NOT NULL', 'c.state = 0'] : []),
    `${by} ${most === back ? 'ASC' : 'DESC'} NULLS LAST`,
    ...(sort === 'lapses' ? ['c.difficulty DESC NULLS LAST'] : []),
    'c.id',
  ].join(', ');
}

/** Its day is here: `end` is when today ends. */
const dueSql = (settings: StudySettings, end: string): string =>
  `(c.standing IN ('learning', 'young', 'mature') AND c.due_at < ${end}::timestamptz AND ${isNotPaused(settings)})`;

/** Words that were given by a deck, by an episode or by a collection are all of the decks. */
const ORIGIN_SQL = `CASE WHEN c.added_from IN ('scene', 'word', 'import', 'anki') THEN c.added_from
  WHEN c.added_from IS NULL THEN NULL ELSE 'list' END`;

/** What readers may type another way: without the accent, "accion" finds "acción", or with a phone's own apostrophe. */
const ALIKE: Record<string, string> = {
  a: 'aáàâäã',
  c: 'cç',
  e: 'eéèêë',
  i: 'iíìîï',
  n: 'nñ',
  o: 'oóòôöõ',
  u: 'uúùûü',
  "'": "'’",
  '’': "'’",
};

/** A pattern for text where some word starts with `q`: "eat" finds "to eat" and not "weather". What starts with a sign,
 * as "(formal" does, is not a word for Postgres. */
function wordStart(q: string): string {
  const letters = [...q].map((char) => {
    const alike = ALIKE[char.normalize('NFD').charAt(0).toLowerCase()];
    return alike ? `[${alike}${char}]` : char.replace(/[.*+?^${}()|[\]\\]/, '\\$&');
  });
  return `${/^[\p{L}\p{N}]/u.test(q) ? '\\m' : ''}${letters.join('')}`;
}

/**
 * What a search looks at: Japanese, anywhere in the word, its reading or the reader's own text; anything else, at the
 * start of a word of the meanings. `whole` are the cards whose word is exactly that, which go first. The sub-queries
 * are not `EXISTS`: with `OR` around it, Postgres may read the whole dictionary first.
 */
export function searchSql(
  { q, kana }: Pick<CardSearch, 'q' | 'kana'>,
  param: (value: string) => string,
): { found: string; whole: string } {
  if ([...q].some((char) => isKana(char) || isKanji(char))) {
    const said = toHiragana(q);
    const written = param(`%${escapeLikePattern(q)}%`);
    const forms = (test: string) =>
      `(SELECT bool_or(${test}) FROM dict.form f WHERE f.word_id = c.word_id AND f.active)`;
    return {
      found: `(c.reading LIKE ${param(`%${escapeLikePattern(said)}%`)} OR c.meaning ILIKE ${written} OR c.note ILIKE ${written}
        OR ${forms(`f.text LIKE ${written}`)} OR ${TITLE_SQL} ILIKE ${written})`,
      whole: `(c.reading = ${param(said)} OR ${forms(`f.text = ${param(q)}`)} OR ${TITLE_SQL} = ${param(q)})`,
    };
  }
  const start = param(wordStart(q));
  const spelled = kana ? param(kana) : null;
  return {
    found: `(${spelled ? `starts_with(c.reading, ${spelled}) OR` : ''} c.meaning ~* ${start} OR c.note ~* ${start}
      OR ${TITLE_SQL} ~* ${start}
      OR (SELECT bool_or(g->>'text' ~* ${start})
            FROM dict.sense s CROSS JOIN LATERAL jsonb_array_elements(s.glosses) g WHERE s.word_id = c.word_id))`,
    whole: spelled ? `c.reading = ${spelled}` : 'false',
  };
}

/** The ones of these cards for which `test` holds, with where each stands, as a table to select from. */
export const cardsWhere = (settings: StudySettings, cards: string, test: string, whole = 'false') =>
  `(SELECT c.*, ${STANDING_SQL} AS standing, ${leechSql(settings)} AS slipping, ${whole} AS whole
      FROM ${cards} c WHERE ${test}) c`;

async function foundCards(
  db: Db,
  userId: number,
  settings: StudySettings,
  search: CardSearch,
): Promise<{ table: string; params: unknown[]; param: (value: unknown) => string }> {
  const params: unknown[] = [userId, await wordsSaid(db, userId, VOCAB_STATE.KNOWN)];
  const param = (value: unknown) => `$${params.push(value)}`;
  const { found, whole } = search.q ? searchSql(search, param) : { found: 'true', whole: 'false' };
  const source = search.source === null ? 'true' : `c.source_id = ${param(search.source)}`;
  return {
    params,
    param,
    table: cardsWhere(settings, browseableCards(CARD_COLUMNS), `${source} AND ${found}`, whole),
  };
}

function filterSql(filter: CardFilter, settings: StudySettings, param: (value: unknown) => string): string {
  switch (filter) {
    case 'next':
      return 'false';
    case 'all':
      return `c.standing <> 'removed'`;
    case 'due':
      return dueSql(settings, param(startOfDay(settings, todayOf(settings) + 1)));
    default:
      return `c.standing = '${filter}'`;
  }
}

/** The ones of what is found that a list shows. The removed ones are all together, wherever they came from. */
function shownSql(
  settings: StudySettings,
  { filter, mark, from, deck }: CardListing,
  param: (value: unknown) => string,
): string {
  const tests = [filterSql(filter, settings, param)];
  if (deck !== null) tests.push(`c.deck_id = ${param(deck)}`);
  if (filter !== 'removed') {
    if (from !== null) tests.push(`${ORIGIN_SQL} = ${param(from)}`);
    if (mark !== null) tests.push(`c.${mark}`);
  }
  return tests.join(' AND ');
}

/** The word of a card as a list shows it. */
export function wordOfCard(
  row: Pick<StudyCardRow, 'reading' | 'meaning'>,
  word: WordSummary | undefined,
): Pick<ListedCard, 'headword' | 'reading' | 'furigana' | 'meaning'> {
  // A word can have several readings, and the dictionary's first one may not be the one on the card.
  const usual = word && toHiragana(word.reading ?? word.headword) === row.reading;
  return {
    headword: word?.headword ?? row.reading,
    reading: word ? (usual ? word.reading : row.reading) : null,
    furigana: usual ? word.furigana : null,
    meaning: row.meaning ?? word?.gloss ?? null,
  };
}

/** The words of some cards for a list, with the key of each card. Some are no word of the dictionary: then it is what their
 * card says. */
export async function describeWords(
  db: Db,
  rows: ReadonlyArray<Pick<StudyCardRow, 'id' | 'word_id' | 'reading' | 'kind' | 'meaning' | 'note' | 'source_id'>>,
  locale: 'en' | 'es',
): Promise<Array<ReturnType<typeof wordOfCard> & Pick<ListedCard, 'key'>>> {
  const ids = rows.map((row) => row.word_id);
  const words = new Map((await wordSummaries(db, ids, locale)).map((word) => [word.id, word]));
  const titles = await loadTitles(
    db,
    rows.flatMap((row) => (isNoteTarget(row.word_id) ? row.id : [])),
  );
  return rows.map((row) => {
    const word = words.get(row.word_id);
    const inAnki = isAnkiDeck(row.source_id);
    const headword = inAnki && !word ? (row.note ?? '') : isNoteTarget(row.word_id) && (titles.get(row.id) ?? '');
    return {
      key: inAnki ? ankiCardKey(row.id) : keyOfRow(row),
      ...wordOfCard(row, word),
      ...(headword !== false && { headword }),
    };
  });
}

/** How each of these cards is going, by its id: the ones here or, with `inAnki`, the ones of the decks of their Anki. */
export async function standingsOf(
  db: Db,
  userId: number,
  settings: StudySettings,
  { ids, inAnki }: { ids: readonly string[]; inAnki: boolean },
): Promise<Map<string, CardStanding>> {
  if (ids.length === 0) return new Map();
  const cards = inAnki ? `(${cardsInAnki()})` : '"StudyCard"';
  const theirs = inAnki ? 'true' : 'c.user_id = $1';
  const rows: Array<{ id: string; standing: CardStanding }> = await db.query(
    `SELECT c.id, c.standing FROM ${cardsWhere(settings, cards, `$1::int IS NOT NULL AND ${theirs} AND c.id = ANY($3::bigint[])`)}`,
    [userId, await wordsSaid(db, userId, VOCAB_STATE.KNOWN), ids],
  );
  return new Map(rows.map(({ id, standing }) => [String(id), standing]));
}

/** How many cards are alike in all that a list tells apart. */
interface Alike {
  deck: number | null;
  /** They are the ones of a deck of their Anki. */
  inAnki: boolean;
  standing: CardStanding;
  due: boolean;
  from: CardOrigin | null;
  slipping: boolean;
  cards: number;
}

const countOf = <T extends string>(names: readonly T[], count: (name: T) => number) =>
  Object.fromEntries(names.map((name) => [name, count(name)])) as Record<T, number>;

const isShown = (filter: CardFilter, { standing, due }: Alike): boolean => {
  if (standing === 'removed' || filter === 'removed') return standing === filter;
  if (filter === 'all') return true;
  return filter === 'due' ? due : standing === filter;
};

/** What a list says of all that was found, for what it shows of it. */
function countsOf(
  found: readonly Alike[],
  { filter, mark, from, deck }: Pick<CardListing, 'filter' | 'mark' | 'from' | 'deck'>,
): Omit<CardPage, 'cards'> {
  const here = found.filter((one) => deck === null || one.deck === deck);
  const sum = (some: readonly Alike[], is: (one: Alike) => boolean) =>
    some.reduce((cards, one) => cards + (is(one) ? one.cards : 0), 0);
  const isMarked = (one: Alike) => mark === null || one[mark];
  const isFrom = (one: Alike) => from === null || one.from === from;
  const under = (name: CardFilter) => (one: Alike) =>
    isShown(name, one) && (name === 'removed' || (isMarked(one) && isFrom(one)));
  // A mark or an origin is of the cards that go on.
  const among = filter === 'next' || filter === 'removed' ? 'all' : filter;
  const decks = new Map<number, number>();
  for (const { deck: id, standing, cards } of found) {
    if (standing !== 'removed' && id !== null) decks.set(id, (decks.get(id) ?? 0) + cards);
  }
  const counts = countOf(CARD_FILTERS, (name) => sum(here, under(name)));
  return {
    counts,
    total: counts[filter],
    own: sum(here, (one) => !one.inAnki && under(filter)(one)),
    marks: countOf(CARD_MARKS, (name) => sum(here, (one) => isShown(among, one) && one[name] && isFrom(one))),
    origins: countOf(CARD_ORIGINS, (name) =>
      sum(here, (one) => isShown(among, one) && one.from === name && isMarked(one)),
    ),
    decks: [...decks].sort(([a], [b]) => a - b).map(([id, cards]) => ({ deck: id, cards })),
  };
}

/** One page of the reader's cards, with how many there are of each kind. */
export async function listCards(
  db: DataSource,
  userId: number,
  listing: CardListing,
  page: number,
  locale: 'en' | 'es',
): Promise<CardPage> {
  const settings = await loadStudySettings(db, userId);
  const { table, params, param } = await foundCards(db, userId, settings, listing);
  const today = [...params, startOfDay(settings, todayOf(settings) + 1)];
  const [found, rows] = await Promise.all([
    db.query(
      `SELECT c.deck_id AS deck, COALESCE(c.source_id < 0, false) AS "inAnki", c.standing, c.slipping,
              ${ORIGIN_SQL} AS "from", ${dueSql(settings, `$${today.length}`)} AS due, count(*)::int AS cards
         FROM ${table} GROUP BY 1, 2, 3, 4, 5, 6`,
      today,
    ) as Promise<Alike[]>,
    db.query(
      `SELECT ${CARD_COLUMNS}, c.standing, c.slipping FROM ${table} WHERE ${shownSql(settings, listing, param)}
        ORDER BY ${orderSql(listing)} LIMIT ${CARDS_PER_PAGE} OFFSET ${(page - 1) * CARDS_PER_PAGE}`,
      params,
    ) as Promise<ListedRow[]>,
  ]);
  const words = await describeWords(db, rows, locale);
  return {
    ...countsOf(found, listing),
    cards: rows.map((row, i) => ({
      ...(words[i] as (typeof words)[number]),
      deck: row.deck_id,
      standing: row.standing,
      slipping: row.slipping,
      lapses: row.lapses,
      dueIn: dueIn(row, settings),
    })),
  };
}

/** The cards of each deck, without the ones of their Anki, and how many are of words that the reader knows. */
export async function countInDecks(
  db: Db,
  userId: number,
  settings: StudySettings,
): Promise<Map<number, { cards: number; known: number }>> {
  const own = cardsWhere(settings, '"StudyCard"', 'c.user_id = $1 AND c.removed_at IS NULL AND c.deck_id IS NOT NULL');
  const rows: Array<{ deck: number; cards: number; known: number }> = await db.query(
    `SELECT c.deck_id AS deck, count(*)::int AS cards,
            count(*) FILTER (WHERE c.standing = 'known' OR (c.standing = 'mature' AND c.kind = 0))::int AS known
       FROM ${own} GROUP BY 1`,
    [userId, await wordsSaid(db, userId, VOCAB_STATE.KNOWN)],
  );
  return new Map(rows.map(({ deck, ...counts }) => [deck, counts]));
}

/** The keys of every card a list shows, page after page. Nothing can be done from here with the ones of their Anki. */
export async function listCardKeys(db: Db, userId: number, listing: CardListing): Promise<string[]> {
  const settings = await loadStudySettings(db, userId);
  const { table, params, param } = await foundCards(db, userId, settings, listing);
  const rows: Array<Pick<StudyCardRow, 'word_id' | 'reading' | 'kind'>> = await db.query(
    `SELECT c.word_id, c.reading, c.kind FROM ${table}
      WHERE ${shownSql(settings, listing, param)} AND COALESCE(c.source_id, 0) >= 0
      ORDER BY ${orderSql(listing)} LIMIT ${MAX_LISTED_KEYS}`,
    params,
  );
  return rows.map(keyOfRow);
}

/** The place of a new card in the line of its deck, where the ones that the reader saved go first. */
async function placeOf(
  db: Db,
  userId: number,
  settings: StudySettings,
  { id, deck_id: deck, state, standing }: ListedRow,
): Promise<number | null> {
  if (state !== 0 || standing !== 'new') return null;
  const [row]: Array<{ place: number }> = await db.query(
    `SELECT place FROM (
       SELECT c.id, row_number() OVER (ORDER BY c.due_at > now(), c.created_at, c.id)::int AS place FROM "StudyCard" c
        WHERE c.user_id = $1 AND c.state = 0 AND c.deck_id IS NOT DISTINCT FROM $2 AND ${comesUp(settings)}
     ) line WHERE id = $3`,
    [userId, deck, id],
  );
  return row?.place ?? null;
}

/** How likely the reader is to remember a card today. Null until it comes back in days. */
const recallToday = (schedule: StudySchedule, rules: StudyRules): number | null =>
  schedule.state === 'review' && schedule.lastReviewAt !== null
    ? recallOf(schedule, elapsedBetween(schedule.lastReviewAt, Date.now(), rules), rules)
    : null;

/** A word marked as known without a StudyCard row yet, shown with its scene and when it was marked. */
async function knownMarkDetail(
  db: DataSource,
  reader: StudyReader,
  key: string,
  word: { wordId: number; reading: string; kind: string },
  locale: 'en' | 'es',
): Promise<CardDetail | null> {
  if (word.kind !== 'reading' || word.wordId <= 0) return null;
  const [mark]: Array<{ updated_at: Date }> = await db.query(
    `SELECT max(u.updated_at) AS updated_at
       FROM "UserVocabularyMark" u
      WHERE u.user_id = $1 AND u.word_id = ANY($2::int[]) AND u.state = ${VOCAB_STATE.KNOWN}
     HAVING count(*) > 0
        AND NOT EXISTS (
          SELECT 1 FROM "StudyCard" c
           WHERE c.user_id = $1 AND c.word_id = $3 AND c.kind = 0
             AND (c.removed_at IS NULL OR c.removed_at >= max(u.updated_at)))`,
    [reader.id, countedAs(word.wordId), word.wordId],
  );
  if (!mark) return null;
  const [reading] = await resolveReadings(db, [word]);
  if (reading !== word.reading) return null;
  const [described] = await completeCards(db, [newSlot(key, word.wordId)], await sceneReader(db, reader), locale);
  if (!described) return null;
  return {
    card: described,
    standing: 'known',
    slipping: false,
    dueIn: null,
    addedAt: mark.updated_at.getTime(),
    addedFrom: null,
    own: null,
    recall: null,
    memory: null,
    position: null,
    scenes: 0,
    reviews: [],
  };
}

/** One card in full with its history, or null when the reader has no such card. */
export async function cardDetail(
  db: DataSource,
  reader: StudyReader,
  key: string,
  locale: 'en' | 'es',
): Promise<CardDetail | null> {
  const card = parseStudyCardKey(key);
  if (!card) return null;
  const settings = await loadStudySettings(db, reader.id);
  const [row]: Array<ListedRow & { created_at: Date }> = await db.query(
    `SELECT ${CARD_COLUMNS}, c.created_at, c.standing, c.slipping
       FROM ${cardsWhere(settings, '"StudyCard"', 'c.user_id = $1 AND c.word_id = $3 AND c.reading = $4 AND c.kind = $5')}`,
    [reader.id, await wordsSaid(db, reader.id, VOCAB_STATE.KNOWN), card.wordId, card.reading, kindCode(card.kind)],
  );
  if (!row) return knownMarkDetail(db, reader, key, card, locale);
  const title = (await sceneTitles(db, reader.id, [row.source_id])).get(row.source_id ?? 0);
  const [[described], histories, brought, scenes, position] = await Promise.all([
    describeStudyCards(db, reader, [row], locale),
    cardHistories(db, [row.id]),
    loadOwn(db, reader.id, [row.id]),
    card.wordId < 0 ? 0 : countScenes(db, reader, { ...card, title }),
    placeOf(db, reader.id, settings, row),
  ]);
  if (!described) return null;
  const hidden = [...brought.values()].filter((one) => !described.own && hasOwnScene(one));
  const { headword } = described.word;
  const own = await describeOwn(
    reader.id,
    hidden.map((one) => ({ row: one, key, headword })),
  );
  const rules = (await loadByDeck(db, reader.id, settings)).rulesOf(row.deck_id);
  const schedule = scheduleOfRow(row);
  const reviews = histories.get(row.id) ?? [];
  return {
    card: described,
    standing: row.standing,
    slipping: row.slipping,
    dueIn: dueIn(row, settings),
    addedAt: row.created_at.getTime(),
    addedFrom: row.added_from,
    own: described.own ?? own.get(row.id) ?? null,
    recall: recallToday(schedule, rules),
    memory: memoryOfCard(reviews, schedule, rules, key),
    position,
    // The one it shows can be a line of its title that does not write the word as the dictionary does.
    scenes: scenes || Number(described.scene !== null),
    reviews,
  };
}

/** The same for one of the decks of their Anki. */
export async function ankiCardDetail(
  db: DataSource,
  { id: userId }: StudyReader,
  key: string,
  locale: 'en' | 'es',
): Promise<AnkiCardDetail | null> {
  const id = Number(/^anki:([1-9]\d{0,14})$/.exec(key)?.[1]);
  if (!id) return null;
  const settings = await loadStudySettings(db, userId);
  const [row]: Array<ListedRow & { created_at: Date }> = await db.query(
    `SELECT ${CARD_COLUMNS}, c.created_at, c.standing, c.slipping
       FROM ${cardsWhere(settings, `(${cardsInAnki()})`, 'c.id = $3')} ORDER BY c.source_id LIMIT 1`,
    [userId, await wordsSaid(db, userId, VOCAB_STATE.KNOWN), id],
  );
  if (!row) return null;
  const deckId = -(row.source_id ?? 0);
  const [[word], [own], drawn, reviews, [deck], { rulesOf }] = await Promise.all([
    describeWords(db, [row], locale),
    db.query(
      `SELECT word_id, reading, kind FROM "StudyCard"
        WHERE user_id = $1 AND word_id = $2 AND kind = 0 AND removed_at IS NULL ORDER BY suspended_at IS NOT NULL, id LIMIT 1`,
      [userId, row.word_id],
    ) as Promise<Array<Pick<StudyCardRow, 'word_id' | 'reading' | 'kind'>>>,
    drawCard(db, userId, deckId, id),
    historyOfCard(db, deckId, id),
    loadDecks(db, userId, deckId),
    loadByDeck(db, userId, settings),
  ]);
  const rules = (deck && deckRules(deck, settings.timeZone)[0]) ?? rulesOf(row.deck_id);
  const schedule = scheduleOfRow(row);
  return {
    ...(word as NonNullable<typeof word>),
    standing: row.standing,
    slipping: row.slipping,
    lapses: row.lapses,
    dueIn: dueIn(row, settings),
    schedule,
    recall: recallToday(schedule, rules),
    memory: memoryOfCard(reviews, schedule, rules, String(id)),
    // Anki numbers the new ones, and here that is their date (`saveListing`).
    position: row.standing === 'new' ? Math.round(schedule.dueAt / 1000) : null,
    addedAt: row.created_at.getTime(),
    reviews,
    drawn,
    own: own ? keyOfRow(own) : null,
  };
}
