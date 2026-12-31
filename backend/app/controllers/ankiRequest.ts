import {
  type AnkiAbout,
  type AnkiCardsQuery,
  ANKI_NOTE_ERRORS,
  type AnkiNames,
  type AnkiNote,
  type AnkiWords,
  MAX_NOTE_BYTES,
  MAX_NOTE_FILES,
  MAX_NOTE_TEXT_BYTES,
  type NoteFile,
} from '@brigadasos/nadeshiko-shared/ankiAddon';
import {
  type AnkiAnswer,
  type AnkiOwn,
  ankiSettings,
  type FieldWord,
  studiedOf,
  wordOf,
} from '@brigadasos/nadeshiko-shared/ankiCards';
import { FSRS_VERSIONS } from '@brigadasos/nadeshiko-shared/fsrs';
import { IMPORT_CHUNK_CARDS, type ImportedCard, type ImportStart } from '@brigadasos/nadeshiko-shared/studyImport';
import { InvalidRequestError } from '@app/errors';
import { readImportCards, readImportStart } from '@app/controllers/studyImportRequest';
import { type Body, isPublicId, isUuid, localeOf, textOf, UNWRITABLE } from '@app/controllers/studyRequest';
import type { NoteResult } from '@app/services/anki/outbox';
import { config } from '@config/config';
import { isRecord, recordOf } from '@brigadasos/nadeshiko-shared/records';
import { DAY_MS } from '@brigadasos/nadeshiko-shared/studyDay';

/** Reading what the site and the add-on say about the reader's Anki. */

/** Names of each kind that are kept to choose from, and characters of all of them together. */
const MAX_NAMES = 2_000;
const MAX_NAME_CHARS = 1_000_000;
/** Characters of a search in Anki, which names every deck the reader chose. */
const MAX_QUERY = 10_000;
const MAX_NOTE_FIELDS = 100;
const MAX_TAGS = 100;
/** Scenes already shown that a request may name. */
const MAX_SHOWN = 100;
const MAX_SCENES = 6;

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The name of something in Anki, as it is there or not at all: cut or cleaned it would be the name of nothing. */
const nameOf = (value: unknown, max = 500): string | null =>
  typeof value === 'string' && value.trim() && value.length <= max && !/[\p{Cc}\p{Cs}]/u.test(value) ? value : null;
/** Our settings have no room for a longer one. */
const fieldOf = (value: unknown) => nameOf(value, 120);

const namesOf = (value: unknown, max: number): string[] =>
  listOf(value)
    .slice(0, max)
    .flatMap((name) => nameOf(name) ?? []);

/** Anybody can ask for a code, and the page that approves it shows this: a version and a system, not a message. */
export function readAbout(raw: unknown): AnkiAbout {
  const about = recordOf(raw);
  const short = (value: unknown) => (typeof value === 'string' && /^[\w.+-]{1,20}$/.test(value) ? value : '');
  return { anki: short(about.anki), addon: short(about.addon), system: short(about.system) };
}

export function readNames(body: Body): AnkiNames {
  const decks = namesOf(body.decks, MAX_NAMES);
  const names = {
    decks,
    main: decks.find((name) => name === body.main),
    fsrs: typeof body.fsrs === 'boolean' ? body.fsrs : undefined,
    noteTypes: listOf(body.noteTypes)
      .slice(0, MAX_NAMES)
      .flatMap((type) => {
        const name = isRecord(type) ? nameOf(type.name) : null;
        return name && isRecord(type) ? [{ name, fields: namesOf(type.fields, MAX_NOTE_FIELDS) }] : [];
      }),
  };
  if (JSON.stringify(names).length > MAX_NAME_CHARS) throw new InvalidRequestError('Too many decks and note types');
  return names;
}

export function readCardsQuery(body: Body): AnkiCardsQuery {
  const decksQuery = nameOf(body.decksQuery, MAX_QUERY);
  const wordField = fieldOf(body.wordField);
  if (!decksQuery || !wordField) throw new InvalidRequestError('Expected the decks and the field with the word');
  return { decksQuery, wordField, readingField: fieldOf(body.readingField) };
}

export function readWords(body: Body): AnkiWords {
  const days = Number(body.matureIntervalDays);
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new InvalidRequestError('Expected a number of days');
  return { ...readCardsQuery(body), matureIntervalDays: days };
}

const numberOf = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** Longer than any field with a word: the rest of a longer one is not looked at. */
const MAX_FIELD = 1_000;

/** The word of a note, from its fields as Anki has them. */
function readWord(word: unknown, reading: unknown): FieldWord {
  if (typeof word !== 'string') throw new InvalidRequestError('Expected a word');
  return wordOf(word.slice(0, MAX_FIELD), typeof reading === 'string' ? reading.slice(0, MAX_FIELD) : undefined);
}

function answerOf(raw: unknown): AnkiAnswer {
  const [at = 0, ease = 0, interval = 0, lastInterval = 0, factor = 0, ms = 0, kind = 0] = listOf(raw).map(numberOf);
  return { at, ease, interval, lastInterval, factor, ms, kind };
}

/** What the cards of an Anki say, as those that the site reads from a file. */
export function readAnkiCards(body: Body): { from: number; cards: ImportedCard[] } {
  const raw = listOf(body.cards);
  if (!Array.isArray(body.cards) || raw.length > IMPORT_CHUNK_CARDS || !raw.every(isRecord)) {
    throw new InvalidRequestError(`Expected up to ${IMPORT_CHUNK_CARDS} cards`);
  }
  const day0 = numberOf(body.day0) ?? 0;
  const cards = raw.map(({ word, reading, wordId, type, queue, due, interval, log }) => {
    const place = {
      type: numberOf(type) ?? 0,
      queue: numberOf(queue) ?? 0,
      due: numberOf(due) ?? 0,
      interval: numberOf(interval) ?? 0,
    };
    return {
      ...readWord(word, reading),
      ...studiedOf(place, listOf(log).map(answerOf), (day) => day0 + day * DAY_MS),
      wordId,
    };
  });
  return readImportCards({ from: body.from ?? 0, cards });
}

export function readHistoryStart({ cards, timeZone, preset, retention, dayStartHour, fsrs }: Body): ImportStart {
  const own: AnkiOwn = {
    // Anki writes a deck's own retention as a percentage.
    retention: (numberOf(retention) ?? 0) / 100 || undefined,
    dayStartHour: numberOf(dayStartHour),
    fsrs: fsrs === false ? false : FSRS_VERSIONS.find((version) => version === fsrs),
  };
  return readImportStart({ source: 'anki', cards, timeZone, settings: ankiSettings(preset, own) }, 0);
}

/** A file of ours, or a sound that the browser changed. Its name is only a name: Anki writes it in its folder. */
function fileOf(raw: unknown): NoteFile {
  const { name, url, data }: Body = recordOf(raw);
  if (typeof name === 'string' && /^[\p{L}\p{N}._-]{1,120}$/u.test(name)) {
    const isOurs = typeof url === 'string' && url.length <= 500 && url.startsWith(`${config.R2_BASE_URL}/`);
    if (isOurs && /\.(webp|mp3|ogg|opus|wav|m4a)$/.test(name)) return { name, url };
    if (typeof data === 'string' && /^[\w+/]+={0,2}$/.test(data) && name.endsWith('.wav')) return { name, data };
  }
  throw new InvalidRequestError('A file of this note cannot be sent');
}

export function readNote(raw: unknown): AnkiNote {
  const note = recordOf(raw);
  const deck = nameOf(note.deck);
  const model = nameOf(note.model);
  const fields = Object.entries(recordOf(note.fields)).map(([name, html]) => {
    if (!nameOf(name) || typeof html !== 'string') throw new InvalidRequestError('Expected the fields of the note');
    return [name, html.replace(UNWRITABLE, '')] as const;
  });
  const media = listOf(note.media);
  if (!deck || !model || fields.length === 0 || fields.length > MAX_NOTE_FIELDS || media.length > MAX_NOTE_FILES) {
    throw new InvalidRequestError('Expected a deck, a note type, their fields and a few files');
  }
  const tags = namesOf(note.tags, MAX_TAGS).filter((tag) => !/\s/.test(tag));
  const word = textOf(note.word, 100);
  const read = { deck, model, fields: Object.fromEntries(fields), tags, media: media.map(fileOf), word };
  if (
    Buffer.byteLength(JSON.stringify(read.fields)) > MAX_NOTE_TEXT_BYTES ||
    Buffer.byteLength(JSON.stringify(read)) > MAX_NOTE_BYTES
  ) {
    throw new InvalidRequestError('This note is too large to wait for Anki');
  }
  return read;
}

export function readResults(body: Body): NoteResult[] {
  return listOf(body.results)
    .slice(0, 100)
    .flatMap((raw): NoteResult[] => {
      if (!isRecord(raw) || !isUuid(raw.id)) return [];
      const noteId = Number.isSafeInteger(raw.noteId) && Number(raw.noteId) > 0 ? Number(raw.noteId) : null;
      const error = ANKI_NOTE_ERRORS.find((name) => name === raw.error);
      // One without a number was not added, whatever it says.
      return [{ id: raw.id, noteId, error: error ?? (raw.error || !noteId ? 'failed' : null) }];
    });
}

export function readWantedScenes(body: Body) {
  const { word, reading } = readWord(body.word, body.reading);
  const exclude = listOf(body.exclude);
  if (!word || exclude.length > MAX_SHOWN || !exclude.every(isPublicId)) {
    throw new InvalidRequestError('Expected a word and the scenes already shown');
  }
  const limit = Number.isInteger(body.limit) ? Math.min(MAX_SCENES, Math.max(1, Number(body.limit))) : 1;
  return { word, reading, exclude, limit, locale: localeOf(body.locale) };
}
