import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import type { AnkiAnswer } from '@brigadasos/nadeshiko-shared/ankiCards';
import type { SqlJsStatic } from 'sql.js';
import { zipParts } from '../app/utils/zip';

/** Files as Anki writes them, from one description: with everything in JSON (schema 11) or in tables (schema 18). */

export interface AnkiCardSpec {
  id: number;
  deck: number;
  ord?: number;
  type?: number;
  queue?: number;
  due?: number;
  interval?: number;
  /** What it remembers of the card, by its name there. */
  memory?: Record<string, number>;
  /** The deck and the date it has at home, while a filtered deck has it. */
  home?: { deck: number; due: number };
  log?: Array<Pick<AnkiAnswer, 'at' | 'ease'> & Partial<AnkiAnswer>>;
}

export interface AnkiSpec {
  /** Seconds. */
  created: number;
  minutesWest?: number;
  dayStartHour?: number;
  /** Whether it has FSRS on. An exported deck does not say it. */
  fsrs?: boolean;
  presets?: Array<{
    id: number;
    /** Zero in one that nobody ever changed. */
    changed?: number;
    retention?: number;
    weights?: number[];
    /** The 34 of FSRS-7. */
    newWeights?: number[];
    /** The 17 of FSRS-4.5, where an older Anki kept them. */
    oldWeights?: number[];
    learningSteps?: number[];
    relearningSteps?: number[];
    newPerDay?: number;
    longest?: number;
    /** From Monday on. */
    easyDays?: number[];
  }>;
  /** With its own goal, in percent. */
  decks: Array<{ id: number; name: string; preset?: number; retention?: number }>;
  kinds: Array<{
    id: number;
    name: string;
    fields: string[];
    fronts: string[];
    backs?: string[];
    css?: string;
    isCloze?: boolean;
  }>;
  notes: Array<{ id: number; kind: number; guid?: string; values: string[]; tags?: string[]; cards: AnkiCardSpec[] }>;
  /** Files that its notes name. One, that none of them does, when it does not say. */
  media?: Array<{ name: string; data: Uint8Array | string }>;
}

const encoder = new TextEncoder();
const json = (value: unknown) => encoder.encode(JSON.stringify(value));
export const unzstd = (data: Uint8Array) => new Uint8Array(zstdDecompressSync(data));

const varint = (value: number): number[] =>
  value < 0x80 ? [value] : [(value % 0x80) + 0x80, ...varint(Math.floor(value / 0x80))];
const bytes = (field: number, value: Uint8Array | string): number[] => {
  const content = typeof value === 'string' ? encoder.encode(value) : value;
  return [...varint(field * 8 + 2), ...varint(content.length), ...content];
};
const whole = (field: number, value: number): number[] => [...varint(field * 8), ...varint(value)];
const float = (field: number, value: number): number[] => [
  ...varint(field * 8 + 5),
  ...new Uint8Array(new Float32Array([value]).buffer),
];
const floats = (field: number, values: number[] = []) => bytes(field, new Uint8Array(new Float32Array(values).buffer));

export function ankiFile(SQL: SqlJsStatic, spec: AnkiSpec, layout: 'old' | 'new'): Blob {
  const db = new SQL.Database();
  const { created, minutesWest, dayStartHour, fsrs, presets = [], decks, kinds, notes } = spec;
  const media = (spec.media ?? [{ name: 'scene.webp', data: 'picture' }]).map(({ name, data }) => ({
    name,
    data: typeof data === 'string' ? encoder.encode(data) : new Uint8Array(data),
  }));
  const config = { creationOffset: minutesWest, rollover: dayStartHour, fsrs };
  db.run(`
    CREATE TABLE cards (id integer PRIMARY KEY, nid integer, did integer, ord integer, type integer, queue integer,
      due integer, ivl integer, odue integer, odid integer, data text);
    CREATE TABLE notes (id integer PRIMARY KEY, guid text, mid integer, flds text, tags text);
    CREATE TABLE revlog (id integer PRIMARY KEY, cid integer, ease integer, ivl integer, lastIvl integer,
      factor integer, time integer, type integer);`);
  if (layout === 'old') {
    db.run('CREATE TABLE col (crt integer, ver integer, conf text, models text, decks text, dconf text)');
    db.run('INSERT INTO col VALUES (?, 11, ?, ?, ?, ?)', [
      created,
      JSON.stringify(config),
      JSON.stringify(
        Object.fromEntries(
          kinds.map(({ id, name, fields, fronts, backs, css = '', isCloze }) => [
            id,
            {
              id,
              name,
              css,
              type: isCloze ? 1 : 0,
              flds: fields.map((field, ord) => ({ name: field, ord, font: 'Arial', size: 20 })),
              tmpls: fronts.map((front, ord) => ({
                name: `Card ${ord + 1}`,
                ord,
                qfmt: front,
                afmt: backs?.[ord] ?? '',
              })),
            },
          ]),
        ),
      ),
      JSON.stringify(
        Object.fromEntries(
          decks.map(({ id, name, preset = 1, retention }) => [
            id,
            { id, name, conf: preset, desiredRetention: retention },
          ]),
        ),
      ),
      JSON.stringify(
        Object.fromEntries(
          presets.map((preset) => [
            preset.id,
            {
              id: preset.id,
              mod: preset.changed ?? created,
              fsrsParams7: preset.newWeights,
              fsrsParams6: preset.weights,
              fsrsWeights: preset.oldWeights,
              desiredRetention: preset.retention,
              new: { delays: preset.learningSteps, perDay: preset.newPerDay },
              lapse: { delays: preset.relearningSteps },
              rev: { maxIvl: preset.longest ?? 36_500 },
              easyDaysPercentages: preset.easyDays ?? [],
            },
          ]),
        ),
      ),
    ]);
  } else {
    db.run(`
      CREATE TABLE col (crt integer, ver integer);
      CREATE TABLE config ("KEY" text PRIMARY KEY, val blob) WITHOUT ROWID;
      CREATE TABLE decks (id integer PRIMARY KEY, name text, kind blob);
      CREATE TABLE deck_config (id integer PRIMARY KEY, name text, mtime_secs integer, config blob);
      CREATE TABLE notetypes (id integer PRIMARY KEY, name text, config blob);
      CREATE TABLE fields (ntid integer, ord integer, name text, config blob, PRIMARY KEY (ntid, ord)) WITHOUT ROWID;
      CREATE TABLE templates (ntid integer, ord integer, name text, config blob, PRIMARY KEY (ntid, ord)) WITHOUT ROWID;`);
    db.run('INSERT INTO col VALUES (?, 18)', [created]);
    for (const [key, value] of Object.entries(config))
      if (value !== undefined) db.run('INSERT INTO config VALUES (?, ?)', [key, json(value)]);
    for (const { id, name, preset = 1, retention } of decks) {
      const own = [...whole(1, preset), ...(retention ? float(10, retention / 100) : [])];
      const kind = Uint8Array.from(bytes(1, Uint8Array.from(own)));
      db.run('INSERT INTO decks VALUES (?, ?, ?)', [id, name.replaceAll('::', '\x1f'), kind]);
    }
    for (const preset of presets) {
      const config = Uint8Array.from([
        ...floats(1, preset.learningSteps),
        ...floats(2, preset.relearningSteps),
        ...floats(3, preset.oldWeights),
        ...floats(4, preset.easyDays),
        ...floats(6, preset.weights),
        ...floats(7, preset.newWeights),
        ...whole(9, preset.newPerDay ?? 0),
        ...whole(16, preset.longest ?? 36_500),
        ...float(37, preset.retention ?? 0),
      ]);
      db.run('INSERT INTO deck_config VALUES (?, ?, ?, ?)', [preset.id, 'preset', preset.changed ?? created, config]);
    }
    for (const { id, name, fields, fronts, backs, css, isCloze } of kinds) {
      const kind = Uint8Array.from([...whole(1, isCloze ? 1 : 0), ...(css ? bytes(3, css) : [])]);
      db.run('INSERT INTO notetypes VALUES (?, ?, ?)', [id, name, kind]);
      const letters = Uint8Array.from([...bytes(3, 'Arial'), ...whole(4, 20)]);
      for (const [ord, field] of fields.entries())
        db.run('INSERT INTO fields VALUES (?, ?, ?, ?)', [id, ord, field, letters]);
      for (const [ord, front] of fronts.entries()) {
        const config = Uint8Array.from([...bytes(1, front), ...bytes(2, backs?.[ord] ?? '')]);
        db.run('INSERT INTO templates VALUES (?, ?, ?, ?)', [id, ord, `Card ${ord + 1}`, config]);
      }
    }
  }
  for (const { id, kind, guid, values, tags = [], cards } of notes) {
    // Anki leaves a space at both ends of them.
    const marks = tags.length > 0 ? ` ${tags.join(' ')} ` : '';
    db.run('INSERT INTO notes VALUES (?, ?, ?, ?, ?)', [id, guid ?? `guid${id}`, kind, values.join('\x1f'), marks]);
    for (const one of cards) {
      const { id: card, deck, ord = 0, type = 0, queue = type, due = 0, interval = 0, home, log = [], memory } = one;
      const data = memory ? JSON.stringify(memory) : '';
      const row = [card, id, deck, ord, type, queue, due, interval, home?.due ?? 0, home?.deck ?? 0, data];
      db.run('INSERT INTO cards VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', row);
      for (const { at, ease, interval: gave = 0, lastInterval = 0, factor = 0, ms = 0, kind: type = 0 } of log)
        db.run('INSERT INTO revlog VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
          at,
          card,
          ease,
          gave,
          lastInterval,
          factor,
          ms,
          type,
        ]);
    }
  }

  const collection = Uint8Array.from(db.export());
  db.close();
  const packed = (data: Uint8Array) => new Uint8Array(zstdCompressSync(data));
  return new Blob(
    zipParts(
      layout === 'old'
        ? [
            { name: 'collection.anki21', data: collection },
            { name: 'media', data: json(Object.fromEntries(media.map(({ name }, index) => [index, name]))) },
            ...media.map(({ data }, index) => ({ name: String(index), data })),
          ]
        : [
            { name: 'collection.anki2', data: encoder.encode('for older versions: “please update”') },
            { name: 'collection.anki21b', data: packed(collection) },
            {
              name: 'media',
              data: packed(
                Uint8Array.from(
                  media.flatMap(({ name, data }) =>
                    bytes(1, Uint8Array.from([...bytes(1, name), ...whole(2, data.length)])),
                  ),
                ),
              ),
            },
            ...media.map(({ data }, index) => ({ name: String(index), data: packed(data) })),
          ],
    ),
  );
}
