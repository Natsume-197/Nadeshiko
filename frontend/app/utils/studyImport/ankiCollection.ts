import { type AnkiAnswer, type AnkiOwn, ankiSettings } from '@brigadasos/nadeshiko-shared/ankiCards';
import type { Database, SqlValue } from 'sql.js';
import type { ImportedSettings } from '@brigadasos/nadeshiko-shared/studyImport';
import { studyDayOf, studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import { type AnkiFile, noteTypes } from '~/utils/ankiFile';
import { protoNumber, readProto } from '~/utils/protobuf';
import {
  ankiCards,
  type AnkiChoice,
  type AnkiOverview,
  decksWith,
  describeKind,
  mainDeck,
  type NoteKind,
  SAMPLES,
  spread,
} from '~/utils/studyImport/anki';
import { isWithoutMedia } from '@brigadasos/nadeshiko-shared/ankiScenes';
import { isRecord, numberOf, type ReadCards } from '~/utils/studyImport/cards';
import { noteLooks } from '~/utils/studyImport/looks';

/** The cards of a file that Anki exported, straight from its tables. */

/** From this version of the tables on, decks and presets have one each instead of a JSON text. */
const HAS_TABLES = 18;
const FIELD_SEPARATOR = '\u001f';
const DAY_SECONDS = 86_400;

/** The deck a card belongs to, also while a filtered deck has it. */
const DECK = 'CASE WHEN c.odid <> 0 THEN c.odid ELSE c.did END';

const rowsOf = (db: Database, sql: string): SqlValue[][] => db.exec(sql)[0]?.values ?? [];

function* each(db: Database, sql: string): Generator<SqlValue[]> {
  const statement = db.prepare(sql);
  try {
    while (statement.step()) yield statement.get();
  } finally {
    statement.free();
  }
}

function parsed(text: SqlValue | undefined): unknown {
  try {
    return JSON.parse(text instanceof Uint8Array ? new TextDecoder().decode(text) : String(text));
  } catch {
    return undefined;
  }
}

function jsonOf(text: SqlValue | undefined): Record<string, unknown> {
  const value = parsed(text);
  return isRecord(value) ? value : {};
}

interface DeckRow {
  name: string;
  preset: number;
  retention?: number;
}

/** What is not in the same place in every version. */
interface Setup {
  decks: Map<string, DeckRow>;
  /** The ones somebody changed, by number and in the shape of the older JSON. */
  presets: Map<number, unknown>;
  /** What is set for all of them. `creationOffset` is how many minutes west of UTC the collection was made. */
  all: Partial<Record<'rollover' | 'creationOffset' | 'fsrs', unknown>>;
}

function olderSetup(db: Database): Setup {
  const [conf, decks, presets] = (rowsOf(db, 'SELECT conf, decks, dconf FROM col')[0] ?? []).map(jsonOf);
  const deckRows = Object.entries(decks ?? {}).flatMap(([id, deck]): Array<[string, DeckRow]> => {
    if (!isRecord(deck)) return [];
    // A percentage here, and a share of one in the tables.
    const percent = numberOf(deck.desiredRetention);
    return [[id, { name: String(deck.name), preset: numberOf(deck.conf) ?? 1, retention: percent && percent / 100 }]];
  });
  return {
    decks: new Map(deckRows),
    presets: new Map(
      Object.entries(presets ?? {}).flatMap(([id, preset]) =>
        isRecord(preset) && preset.mod ? [[Number(id), preset]] : [],
      ),
    ),
    all: conf ?? {},
  };
}

/** The numbers of a packed list of a protobuf message. */
function floatsOf(value: unknown): number[] {
  if (!(value instanceof Uint8Array)) return [];
  const view = new DataView(value.buffer, value.byteOffset, value.byteLength);
  return Array.from({ length: Math.floor(value.byteLength / 4) }, (_, index) => view.getFloat32(index * 4, true));
}

/** The fields of Anki's `DeckConfig.Config`, `Deck.KindContainer` and `Deck.Normal`. */
const LEARN_STEPS = 1;
const RELEARN_STEPS = 2;
const EASY_DAYS = 4;
const FSRS_4 = 3;
const FSRS_5 = 5;
const FSRS_6 = 6;
const FSRS_7 = 7;
const NEW_PER_DAY = 9;
const LONGEST_INTERVAL = 16;
const RETENTION = 37;
const NORMAL_DECK = 1;
const PRESET = 1;
const OWN_RETENTION = 10;

function newerSetup(db: Database): Setup {
  const all = rowsOf(db, `SELECT "KEY", val FROM config WHERE "KEY" IN ('rollover', 'creationOffset', 'fsrs')`);
  return {
    decks: new Map(
      rowsOf(db, 'SELECT id, name, kind FROM decks').map(([id, name, kind]) => {
        const normal = readProto(kind as Uint8Array)
          .get(NORMAL_DECK)
          ?.at(-1);
        const own = readProto(normal instanceof Uint8Array ? normal : new Uint8Array());
        return [
          String(id),
          {
            name: String(name).replaceAll(FIELD_SEPARATOR, '::'),
            preset: protoNumber(own, PRESET) || 1,
            retention: protoNumber(own, OWN_RETENTION) || undefined,
          },
        ];
      }),
    ),
    presets: new Map(
      rowsOf(db, 'SELECT id, config FROM deck_config WHERE mtime_secs <> 0').map(([id, config]) => {
        const preset = readProto(config as Uint8Array);
        const list = (field: number) => floatsOf(preset.get(field)?.at(-1));
        return [
          Number(id),
          {
            fsrsParams7: list(FSRS_7),
            fsrsParams6: list(FSRS_6),
            fsrsParams5: list(FSRS_5),
            fsrsWeights: list(FSRS_4),
            desiredRetention: protoNumber(preset, RETENTION),
            new: { delays: list(LEARN_STEPS), perDay: protoNumber(preset, NEW_PER_DAY) },
            lapse: { delays: list(RELEARN_STEPS) },
            rev: { maxIvl: protoNumber(preset, LONGEST_INTERVAL) },
            easyDaysPercentages: list(EASY_DAYS),
          },
        ];
      }),
    ),
    all: Object.fromEntries(all.map(([key, value]) => [String(key), parsed(value)])),
  };
}

export interface AnkiCollection {
  overview: AnkiOverview;
  read: (choice: AnkiChoice) => Promise<ReadCards>;
}

/** `timeZone` is the reader's: Anki counts days by the clock of the computer. */
export function readCollection({ db, schema, media }: Omit<AnkiFile, 'close'>, timeZone: string): AnkiCollection {
  const sizeOf = (name: string) => media.get(name)?.size;
  const { decks, presets, all } = schema < HAS_TABLES ? olderSetup(db) : newerSetup(db);

  const groups = [
    ...each(
      db,
      `SELECT deck, kind, count(*), sum(freshCards = cards), sum(cards), sum(freshCards)
         FROM (SELECT ${DECK} AS deck, n.mid AS kind, count(*) AS cards, sum(c.type = 0) AS freshCards
                 FROM cards c JOIN notes n ON n.id = c.nid GROUP BY c.nid, ${DECK})
        GROUP BY deck, kind`,
    ),
  ].map(([deck, kind, ...counts]) => {
    const [notes = 0, fresh = 0, cards = 0, freshCards = 0] = counts.map(Number);
    return { deck: String(deck), kind: String(kind), notes, fresh, cards, freshCards };
  });

  const kinds = noteTypes({ db, schema })
    .filter((type) => groups.some(({ kind }) => kind === String(type.id)))
    .map((type): NoteKind => {
      const ids = rowsOf(db, `SELECT id FROM notes WHERE mid = ${type.id} ORDER BY id`).map(([id]) => Number(id));
      const some = rowsOf(db, `SELECT flds FROM notes WHERE id IN (${spread(ids, SAMPLES).join(',')})`);
      return {
        id: String(type.id),
        name: type.name,
        fields: type.fields.map((field) => field.name),
        type,
        samples: some.map(([fields]) => String(fields).split(FIELD_SEPARATOR)),
      };
    });

  const overview: AnkiOverview = {
    decks: decksWith(groups, (id) => decks.get(id)?.name ?? id),
    kinds: kinds.map(describeKind),
    noHistory:
      rowsOf(db, 'SELECT EXISTS (SELECT 1 FROM revlog) OR EXISTS (SELECT 1 FROM cards WHERE type > 0)')[0]?.[0] !== 1,
    noMedia: isWithoutMedia(
      kinds.flatMap((kind) => kind.samples),
      sizeOf,
    ),
  };

  const created = Number(rowsOf(db, 'SELECT crt FROM col')[0]?.[0] ?? 0);
  const minutesWest = numberOf(all.creationOffset);
  const firstDay =
    minutesWest === undefined
      ? studyDayOf(created * 1000, timeZone, 0)
      : Math.floor((created - minutesWest * 60) / DAY_SECONDS);
  // At noon it is the same day wherever the reader makes their day begin.
  const dayAt = (day: number) => studyDayStart(firstDay + day, timeZone, 12);

  /** The FSRS that gives their dates. Exported decks do not say it, but with it on, each card has its memory with it. */
  function fsrsThere(): AnkiOwn['fsrs'] {
    if (all.fsrs === false) return false;
    const has = (key: string) =>
      rowsOf(db, `SELECT EXISTS (SELECT 1 FROM cards WHERE instr(data, '"${key}":') > 0)`)[0]?.[0] === 1;
    if (has('s_fast')) return 7;
    if (has('s') || all.fsrs) return 6;
    return overview.noHistory ? undefined : false;
  }

  /** As the deck they study most is set up. A deck saved without its preset comes with Anki's own, which says nothing. */
  function settingsFor(choice: AnkiChoice): ImportedSettings | null {
    const { preset, retention } = decks.get(mainDeck(overview, choice)?.id ?? '') ?? {};
    const own = { retention, dayStartHour: numberOf(all.rollover), fsrs: fsrsThere() };
    return ankiSettings(preset && presets.get(preset), own);
  }

  return {
    overview,
    async read(choice) {
      const inside = new Set(groups.flatMap(({ deck, kind }) => (choice.decks.includes(deck) ? [kind] : [])));
      const looks = choice.asInAnki
        ? await noteLooks(
            kinds.filter(({ id }) => inside.has(id)),
            media,
          )
        : null;
      const cards = ankiCards(kinds, choice, sizeOf, looks?.placeOf);
      const chosen = choice.decks.map(Number).filter(Number.isInteger).join(',');
      for (const row of each(
        db,
        `SELECT c.id, c.nid, n.mid, n.guid, n.flds, c.ord, c.type, c.queue,
                CASE WHEN c.odid <> 0 AND c.odue <> 0 THEN c.odue ELSE c.due END, c.ivl, ${DECK}
           FROM cards c JOIN notes n ON n.id = c.nid
          WHERE ${DECK} IN (${chosen}) ORDER BY c.nid, c.ord`,
      )) {
        const [card, note, kind, guid, fields, ord, type, queue, due, interval, deck] = row;
        cards.add({
          card: Number(card),
          note: Number(note),
          kind: String(kind),
          deck: decks.get(String(deck))?.name,
          guid: String(guid),
          values: String(fields).split(FIELD_SEPARATOR),
          ord: Number(ord),
          type: Number(type),
          queue: Number(queue),
          due: Number(due),
          interval: Number(interval),
        });
      }

      const history = new Map<number, AnkiAnswer[]>(cards.ids().map((id) => [id, []]));
      for (const row of each(
        db,
        'SELECT cid, id, ease, ivl, lastIvl, factor, time, type FROM revlog ORDER BY cid, id',
      )) {
        const [card = 0, at = 0, ease = 0, interval = 0, lastInterval = 0, factor = 0, ms = 0, kind = 0] =
          row.map(Number);
        history.get(card)?.push({ at, ease, interval, lastInterval, factor, ms, kind });
      }
      const read = cards.read((card) => history.get(card) ?? [], dayAt, settingsFor(choice));
      if (!looks) return read;
      const noteWith = db.prepare('SELECT mid, flds, tags FROM notes WHERE id = ?');
      return {
        ...read,
        types: looks.types,
        async noteOf(note) {
          const [kind, fields, tags] = noteWith.get([note]);
          noteWith.reset();
          return looks.noteOf(String(kind), String(fields).split(FIELD_SEPARATOR), String(tags).trim());
        },
      };
    },
  };
}
