import type { SqlJsStatic } from 'sql.js';
import type { AnkiReview } from '@brigadasos/nadeshiko-shared/ankiHistory';
import { MAX_INTERVAL_DAYS } from '@brigadasos/nadeshiko-shared/study';
import { zipParts, type ZipEntry } from '~/utils/zip';

/**
 * Writes the package that Anki, AnkiDroid and AnkiMobile import (`.apkg`): a zip with one SQLite collection and its
 * media. This is the older of Anki's two layouts (schema 11, `collection.anki21`), the one every version reads.
 */

export interface AnkiNoteType {
  /** Always the same for one look, so importing twice does not leave two copies of it. */
  id: number;
  name: string;
  /** Set for a look that is not ours: Anki then keeps the copy the reader may already have, with their own changes. */
  borrowed?: boolean;
  /** What the card itself is called. */
  card?: string;
  fields: readonly string[];
  front: string;
  back: string;
  css: string;
}

export const ANKI_NEW = 0;
export const ANKI_LEARNING = 1;
export const ANKI_REVIEW = 2;
export const ANKI_RELEARNING = 3;
export type AnkiCardType = typeof ANKI_NEW | typeof ANKI_LEARNING | typeof ANKI_REVIEW | typeof ANKI_RELEARNING;

export interface AnkiCard {
  type: AnkiCardType;
  suspended: boolean;
  /** A new card's position, a learning card's time in seconds, or a review card's day counted from `firstDay`. */
  due: number;
  intervalDays: number;
  reps: number;
  lapses: number;
  stepsLeft: number;
  /** FSRS memory, as Anki keeps it with the card. */
  memory: { s: number; d: number; dr: number; decay: number; lrt: number } | null;
}

export interface AnkiNote {
  /** Names the note for good: importing it again updates it instead of adding another. */
  guid: string;
  addedAt: number;
  /** The look of this one, when it is not the look of the file. */
  noteType?: AnkiNoteType;
  fields: readonly string[];
  tags: readonly string[];
  card: AnkiCard;
  reviews: readonly AnkiReview[];
}

export interface AnkiPreset {
  id: number;
  name: string;
  retention: number;
  weights: readonly number[];
  learningSteps: readonly number[];
  relearningSteps: readonly number[];
  newPerDay: number;
  maxIntervalDays: number;
  /** What each day of the week can have, Sunday first. */
  weekdayLoad?: readonly number[];
}

export interface AnkiPackage {
  deck: { id: number; name: string; about?: string };
  preset: AnkiPreset;
  noteType: AnkiNoteType;
  notes: readonly AnkiNote[];
  media: readonly ZipEntry[];
  /** When the day that review cards count from begins, and how far its clock is from UTC. */
  firstDay: { startsAt: number; minutesWest: number; dayStartHour: number };
  now: number;
}

const SCHEMA = `
CREATE TABLE col (id integer PRIMARY KEY, crt integer NOT NULL, mod integer NOT NULL, scm integer NOT NULL,
  ver integer NOT NULL, dty integer NOT NULL, usn integer NOT NULL, ls integer NOT NULL, conf text NOT NULL,
  models text NOT NULL, decks text NOT NULL, dconf text NOT NULL, tags text NOT NULL);
CREATE TABLE notes (id integer PRIMARY KEY, guid text NOT NULL, mid integer NOT NULL, mod integer NOT NULL,
  usn integer NOT NULL, tags text NOT NULL, flds text NOT NULL, sfld integer NOT NULL, csum integer NOT NULL,
  flags integer NOT NULL, data text NOT NULL);
CREATE TABLE cards (id integer PRIMARY KEY, nid integer NOT NULL, did integer NOT NULL, ord integer NOT NULL,
  mod integer NOT NULL, usn integer NOT NULL, type integer NOT NULL, queue integer NOT NULL, due integer NOT NULL,
  ivl integer NOT NULL, factor integer NOT NULL, reps integer NOT NULL, lapses integer NOT NULL, left integer NOT NULL,
  odue integer NOT NULL, odid integer NOT NULL, flags integer NOT NULL, data text NOT NULL);
CREATE TABLE revlog (id integer PRIMARY KEY, cid integer NOT NULL, usn integer NOT NULL, ease integer NOT NULL,
  ivl integer NOT NULL, lastIvl integer NOT NULL, factor integer NOT NULL, time integer NOT NULL, type integer NOT NULL);
CREATE TABLE graves (usn integer NOT NULL, oid integer NOT NULL, type integer NOT NULL);
CREATE INDEX ix_notes_usn ON notes (usn);
CREATE INDEX ix_cards_usn ON cards (usn);
CREATE INDEX ix_revlog_usn ON revlog (usn);
CREATE INDEX ix_cards_nid ON cards (nid);
CREATE INDEX ix_cards_sched ON cards (did, queue, due);
CREATE INDEX ix_revlog_cid ON revlog (cid);
CREATE INDEX ix_notes_csum ON notes (csum);
`;

/** Anki separates the fields of a note with this character. */
const FIELD_SEPARATOR = '\u001f';
/** Invisible characters and halves of an emoji. Anki refuses the whole file for one of them in a pasted text. */
const UNREADABLE = /(?![\n\t])[\p{Cc}\p{Cs}]/gu;
const SUSPENDED = -1;
/** Anki's own starting ease, for a reader who does not use FSRS there. */
const STARTING_EASE = 2500;

const LATEX_PRE =
  '\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n' +
  '\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n';

function noteTypeJson(type: AnkiNoteType, deckId: number, seconds: number) {
  return {
    [type.id]: {
      id: type.id,
      name: type.name,
      type: 0,
      mod: type.borrowed ? 1 : seconds,
      usn: -1,
      sortf: 0,
      did: deckId,
      tmpls: [
        {
          name: type.card ?? 'Card 1',
          ord: 0,
          qfmt: type.front,
          afmt: type.back,
          bqfmt: '',
          bafmt: '',
          did: null,
          bfont: '',
          bsize: 0,
        },
      ],
      flds: type.fields.map((name, ord) => ({ name, ord, sticky: false, rtl: false, font: 'Arial', size: 20 })),
      css: type.css,
      latexPre: LATEX_PRE,
      latexPost: '\\end{document}',
      latexsvg: false,
      req: [[0, 'any', [0]]],
    },
  };
}

function deckJson({ id, name, about = '' }: AnkiPackage['deck'], preset: number, seconds: number) {
  const nothing = [0, 0];
  return {
    id,
    name,
    mod: seconds,
    usn: -1,
    lrnToday: nothing,
    revToday: nothing,
    newToday: nothing,
    timeToday: nothing,
    collapsed: false,
    browserCollapsed: false,
    desc: about,
    dyn: 0,
    conf: preset,
    extendNew: 0,
    extendRev: 0,
  };
}

/** From Monday on, as Anki has them: a normal day, one with less, or one with as little as it can. */
const easyDays = ([sunday = 1, ...rest]: readonly number[]) =>
  [...rest, sunday].map((share) => (share >= 1 ? 1 : share > 0 ? 0.5 : 0));

function presetJson(preset: Pick<AnkiPreset, 'id' | 'name'> & Partial<AnkiPreset>, seconds: number) {
  return {
    id: preset.id,
    mod: seconds,
    name: preset.name,
    usn: -1,
    maxTaken: 60,
    autoplay: true,
    timer: 0,
    replayq: true,
    new: {
      bury: false,
      delays: preset.learningSteps ?? [1, 10],
      initialFactor: STARTING_EASE,
      ints: [1, 4, 0],
      order: 1,
      perDay: preset.newPerDay ?? 20,
    },
    rev: {
      bury: false,
      ease4: 1.3,
      ivlFct: 1,
      maxIvl: preset.maxIntervalDays ?? MAX_INTERVAL_DAYS,
      perDay: 9999,
      hardFactor: 1.2,
    },
    lapse: { delays: preset.relearningSteps ?? [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 },
    dyn: false,
    fsrsParams6: preset.weights ?? [],
    desiredRetention: preset.retention ?? 0.9,
    // The one that gave the intervals of the history. Anki needs it for a card that came here already learned.
    sm2Retention: preset.retention ?? 0.9,
    ...(preset.weekdayLoad ? { easyDaysPercentages: easyDays(preset.weekdayLoad) } : {}),
  };
}

/** What Anki compares to find notes with the same first field. */
async function fieldChecksum(field: string): Promise<number> {
  const plain = field.replace(/<[^>]*>/g, '');
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(plain));
  return new DataView(digest).getUint32(0);
}

/** Hands out the wanted number, or the next one free: ids here are times, and two things can share one. */
function uniqueIds(): (wanted: number) => number {
  const used = new Set<number>();
  return (wanted) => {
    let id = Math.max(1, Math.round(wanted));
    while (used.has(id)) id += 1;
    used.add(id);
    return id;
  };
}

/** The file, ready to download. `SQL` is the loaded `sql.js`. */
export async function ankiPackage(SQL: SqlJsStatic, content: AnkiPackage): Promise<Blob> {
  const { deck, preset, noteType, media, firstDay, now } = content;
  const seconds = Math.floor(now / 1000);
  const notes = content.notes.map((note) => ({
    ...note,
    fields: note.fields.map((field) => field.replace(UNREADABLE, '')),
  }));
  const types = new Map([noteType, ...notes.flatMap((note) => note.noteType ?? [])].map((type) => [type.id, type]));
  const checksums = await Promise.all(notes.map((note) => fieldChecksum(note.fields[0] ?? '')));

  const db = new SQL.Database();
  try {
    db.run(SCHEMA);
    db.run('BEGIN');
    db.run('INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, ?)', [
      Math.floor(firstDay.startsAt / 1000),
      now,
      now,
      JSON.stringify({
        activeDecks: [deck.id],
        curDeck: deck.id,
        curModel: noteType.id,
        addToCur: true,
        collapseTime: 1200,
        creationOffset: firstDay.minutesWest,
        dayLearnFirst: false,
        dueCounts: true,
        estTimes: true,
        newSpread: 0,
        nextPos: notes.length + 1,
        rollover: firstDay.dayStartHour,
        sched2021: true,
        schedVer: 2,
        sortBackwards: false,
        sortType: 'noteFld',
        timeLim: 0,
      }),
      JSON.stringify(Object.assign({}, ...[...types.values()].map((type) => noteTypeJson(type, deck.id, seconds)))),
      JSON.stringify({
        1: deckJson({ id: 1, name: 'Default' }, 1, 0),
        [deck.id]: deckJson(deck, preset.id, seconds),
      }),
      JSON.stringify({ 1: presetJson({ id: 1, name: 'Default' }, 0), [preset.id]: presetJson(preset, seconds) }),
      '{}',
    ]);

    const addNote = db.prepare('INSERT INTO notes VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, ?)');
    const addCard = db.prepare('INSERT INTO cards VALUES (?, ?, ?, 0, ?, -1, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?)');
    const addReview = db.prepare('INSERT INTO revlog VALUES (?, ?, -1, ?, ?, ?, ?, ?, ?)');
    const noteId = uniqueIds();
    const reviewId = uniqueIds();
    notes.forEach((note, index) => {
      const id = noteId(note.addedAt);
      const { card } = note;
      const tags = note.tags.length > 0 ? ` ${note.tags.join(' ')} ` : '';
      addNote.run([
        id,
        note.guid,
        (note.noteType ?? noteType).id,
        seconds,
        tags,
        note.fields.join(FIELD_SEPARATOR),
        note.fields[0] ?? '',
        checksums[index] ?? 0,
        '',
      ]);
      const learned = card.type === ANKI_REVIEW || card.type === ANKI_RELEARNING;
      addCard.run([
        id,
        id,
        deck.id,
        seconds,
        card.type,
        card.suspended ? SUSPENDED : card.type === ANKI_RELEARNING ? ANKI_LEARNING : card.type,
        card.due,
        card.intervalDays,
        learned ? STARTING_EASE : 0,
        card.reps,
        card.lapses,
        card.stepsLeft,
        card.memory ? JSON.stringify(card.memory) : '{}',
      ]);
      for (const review of note.reviews) {
        addReview.run([
          reviewId(review.at),
          id,
          review.ease,
          review.interval,
          review.lastInterval,
          review.factor,
          review.ms,
          review.kind,
        ]);
      }
    });
    for (const statement of [addNote, addCard, addReview]) statement.free();
    db.run('COMMIT');

    const encoder = new TextEncoder();
    const names = Object.fromEntries(media.map((file, index) => [index, file.name]));
    return new Blob(
      zipParts([
        { name: 'collection.anki21', data: new Uint8Array(db.export()) },
        { name: 'media', data: encoder.encode(JSON.stringify(names)) },
        ...media.map((file, index) => ({ name: String(index), data: file.data })),
      ]),
      { type: 'application/octet-stream' },
    );
  } finally {
    db.close();
  }
}

/** Loads SQLite, about 330 KB compressed, only when a file is made. */
export async function loadSqlite(): Promise<SqlJsStatic> {
  const [{ default: initSqlJs }, { default: wasm }] = await Promise.all([
    import('sql.js'),
    import('sql.js/dist/sql-wasm-browser.wasm?url'),
  ]);
  return initSqlJs({ locateFile: () => wasm });
}
