import type { DataSource } from 'typeorm';
import type { StudySchedule } from '@brigadasos/nadeshiko-shared/study';
import type { ImportedLook, ImportedScene } from '@brigadasos/nadeshiko-shared/studyImport';
import type {
  DeckSettings,
  KanjiSelection,
  ExportedReview,
  SourceOptions,
  StudySourceKind,
} from '@brigadasos/nadeshiko-shared/studyApi';
import { wordSummaries } from '@app/services/dictionary/vocabulary';
import { CARD_COLUMNS, keyOfRow, scheduleOfRow, type StudyCardRow } from './cards';
import type { Db } from './db';
import { exportLooks, LOOK_CHARS, TITLE_SQL } from './own/looks';
import { exportOwn } from './own/scenes';
import { originName } from './reviews';
import { describeStudyCards, type StudyReader, type StudySessionCard } from './session';

/**
 * A reader's cards with their whole history, a page at a time, for the files the site builds in the browser: a JSON
 * backup, a spreadsheet and a deck for Anki. The heavy part, putting a file together, never happens here.
 */

/** Answers in one page, and letters of what the notes of its cards say. It ends early when its cards have more: an import
 * can bring thousands with each one. */
const PAGE_ANSWERS = 20_000;
const PAGE_LOOK_CHARS = 5_000_000;

/** A type and not an interface, so it fits the account export, whose contract leaves these cards open. */
export type ExportedCard = {
  key: string;
  word: string;
  /** The name of its deck. */
  deck: string | null;
  schedule: StudySchedule;
  suspended: boolean;
  removed: boolean;
  addedAt: number;
  addedFrom: string;
  segment: string | null;
  pinned: boolean;
  meaning: string | null;
  note: string | null;
  reviews: ExportedReview[];
  /** What it had in the app it came from, with the names that its files had there. */
  own?: ImportedScene;
  /** How it looked there. */
  look?: ImportedLook;
  /** The dictionary entry and the scene, when the file shows them. */
  content?: Pick<StudySessionCard, 'word' | 'scene' | 'own' | 'wordSound' | 'ambiguous' | 'kanji'>;
};

interface Row extends StudyCardRow {
  created_at: Date;
  deck: string | null;
  segment: string | null;
  title: string | null;
  answers: number;
  look_chars: number;
}

/** The history of these cards, oldest first, by card id. Without what the reader has cleared, unless `all` of it is wanted. */
export async function cardHistories(
  db: Db,
  cardIds: readonly string[],
  all = false,
): Promise<Map<string, ExportedReview[]>> {
  const rows: Array<{
    client_id: string;
    card_id: string;
    reviewed_at: Date;
    rating: number;
    interval: number;
    duration_ms: number;
    state_before: number;
    origin: number;
    segment: string | null;
  }> = await db.query(
    `SELECT r.client_id, r.card_id, r.reviewed_at, r.rating, r.interval, r.duration_ms, r.state_before, r.origin,
            s.public_id AS segment
       FROM "StudyReview" r LEFT JOIN "Segment" s ON s.id = r.segment_id
      WHERE r.card_id = ANY($1::bigint[]) AND r.undone_at IS NULL ${all ? '' : 'AND r.forgotten_at IS NULL'}
      ORDER BY r.card_id, r.reviewed_at, r.client_id`,
    [cardIds],
  );
  const histories = new Map<string, ExportedReview[]>();
  for (const row of rows) {
    const list = histories.get(row.card_id) ?? [];
    list.push({
      id: row.client_id,
      at: row.reviewed_at.getTime(),
      rating: row.rating,
      interval: row.interval,
      ms: row.duration_ms,
      state: row.state_before,
      segment: row.segment,
      origin: originName(row.origin),
    });
    histories.set(row.card_id, list);
  }
  return histories;
}

export async function countStudyCards(db: DataSource, userId: number): Promise<number> {
  const [row] = await db.query(
    'SELECT count(*)::int AS cards FROM "StudyCard" WHERE user_id = $1 AND removed_at IS NULL',
    [userId],
  );
  return row?.cards ?? 0;
}

export type ExportedSource = {
  kind: StudySourceKind;
  kanji?: KanjiSelection;
  /** Which of these it has depends on its kind. */
  list: string | null;
  media: string | null;
  episode: number | null;
  collection: string | null;
  /** The name of a text of theirs. */
  text: string | null;
  active: boolean;
  /** Which of its words they want, and in what order: only what they changed. */
  options: Partial<SourceOptions>;
};

export type ExportedDeck = {
  name: string;
  createdAt: number;
  /** What it does in its own way: only what they changed. */
  settings: DeckSettings;
  /** The deck of their Anki that goes in it. */
  anki: string | null;
  /** Where its new words come from, first the one that gives them first. */
  sources: ExportedSource[];
};

/** The reader's decks and what gives them words, by the names the site uses: our own numbers say nothing outside it. */
export async function exportStudyDecks(db: Db, userId: number): Promise<ExportedDeck[]> {
  const [decks, sources]: [
    Array<Omit<ExportedDeck, 'sources'> & { id: number }>,
    Array<ExportedSource & { deck: number; first: number | null }>,
  ] = await Promise.all([
    db.query(
      `SELECT d.id, d.name, (extract(epoch FROM d.created_at) * 1000)::float8 AS "createdAt", d.settings, a.name AS anki
         FROM "StudyDeck" d LEFT JOIN "AnkiDeck" a ON a.id = d.anki_deck_id
        WHERE d.user_id = $1 AND d.removed_at IS NULL ORDER BY d.position, d.id DESC`,
      [userId],
    ),
    db.query(
      `SELECT s.deck_id AS deck, s.kind, s.kanji, s.first, w.slug AS list, m.public_id AS media, s.episode,
              c.public_id AS collection, t.name AS text, s.active, s.options
         FROM "StudySource" s
         LEFT JOIN "WordSet" w ON w.id = s.word_set_id
         LEFT JOIN "Media" m ON m.id = s.media_id
         LEFT JOIN "Collection" c ON c.id = s.collection_id
         LEFT JOIN "StudyText" t ON t.id = s.text_id
        WHERE s.user_id = $1 AND s.deck_id IS NOT NULL AND s.removed_at IS NULL ORDER BY s.position, s.id`,
      [userId],
    ),
  ]);
  return decks.map(({ id, ...deck }) => ({
    ...deck,
    sources: sources
      .filter((source) => source.deck === id)
      .map(({ deck: _deck, first, list, kanji, ...source }) => ({
        ...source,
        ...(kanji && { kanji }),
        list: first === null ? list : `common-${first}`,
      })),
  }));
}

export type WatchedEpisode = { media: string; episode: number; watchedAt: number };

/** The episodes that they said they watched, to go over their words. */
export async function exportWatched(db: Db, userId: number): Promise<WatchedEpisode[]> {
  return db.query(
    `SELECT m.public_id AS media, s.episode, (extract(epoch FROM s.watched_at) * 1000)::float8 AS "watchedAt"
       FROM "StudySource" s JOIN "Media" m ON m.id = s.media_id
      WHERE s.user_id = $1 AND s.watched_at IS NOT NULL ORDER BY s.watched_at`,
    [userId],
  );
}

export async function exportStudyPage(
  db: DataSource,
  reader: StudyReader,
  options: {
    after: string;
    limit: number;
    content: boolean;
    /** Also how they looked in Anki, with all that their notes say. */
    looks?: boolean;
    removed?: boolean;
    locale: 'en' | 'es';
    /** A condition on the cards `c` of reader `$1`, to have only those. */
    only?: string;
  },
): Promise<{ cards: ExportedCard[]; next: string | null }> {
  const { after, limit, content, looks = false, removed = false, locale, only = 'TRUE' } = options;
  const rows: Row[] = await db.query(
    `SELECT ${CARD_COLUMNS}, c.created_at, s.public_id AS segment, d.name AS deck, ${TITLE_SQL} AS title,
            ${looks ? LOOK_CHARS : 0}::int AS look_chars,
            (SELECT count(*)::int FROM "StudyReview" r WHERE r.card_id = c.id AND r.undone_at IS NULL
                AND r.forgotten_at IS NULL) AS answers
       FROM "StudyCard" c
       LEFT JOIN "Segment" s ON s.id = c.segment_id
       LEFT JOIN "StudyDeck" d ON d.id = c.deck_id AND d.removed_at IS NULL
      WHERE c.user_id = $1 AND c.id > $2 ${removed ? '' : 'AND c.removed_at IS NULL'} AND ${only}
      ORDER BY c.id LIMIT $3`,
    [reader.id, after, limit + 1],
  );
  let [answers, chars] = [0, 0];
  const page = rows.slice(0, limit).filter((row, i) => {
    answers += row.answers;
    chars += row.look_chars;
    return i === 0 || (answers <= PAGE_ANSWERS && chars <= PAGE_LOOK_CHARS);
  });
  if (page.length === 0) return { cards: [], next: null };
  const ids = page.map((row) => row.id);
  const [histories, own, look, summaries, described] = await Promise.all([
    cardHistories(db, ids),
    exportOwn(db, ids),
    looks ? exportLooks(db, ids) : Promise.resolve(new Map<string, ImportedLook>()),
    wordSummaries(
      db,
      page.map((row) => row.word_id).filter((id) => id > 0),
      locale,
    ),
    // The files that show them have our design.
    content ? describeStudyCards(db, reader, page, locale, false) : Promise.resolve([]),
  ]);

  const headwords = new Map(summaries.map((word) => [word.id, word.headword]));
  const contents = new Map(described.map((card) => [card.key, card]));
  return {
    next: rows.length > page.length ? (page.at(-1)?.id ?? null) : null,
    cards: page.map((row): ExportedCard => {
      const key = keyOfRow(row);
      const shown = contents.get(key);
      return {
        key,
        word: headwords.get(row.word_id) ?? row.title ?? row.reading,
        deck: row.deck,
        schedule: scheduleOfRow(row),
        suspended: row.suspended_at !== null,
        removed: row.removed_at !== null,
        addedAt: row.created_at.getTime(),
        addedFrom: row.added_from,
        segment: row.segment,
        pinned: row.pinned,
        meaning: row.meaning,
        note: row.note,
        reviews: histories.get(row.id) ?? [],
        own: own.get(row.id),
        look: look.get(row.id),
        content: shown && {
          word: shown.word,
          kanji: shown.kanji,
          scene: shown.scene,
          own: shown.own,
          wordSound: shown.wordSound,
          ambiguous: shown.ambiguous,
        },
      };
    }),
  };
}
