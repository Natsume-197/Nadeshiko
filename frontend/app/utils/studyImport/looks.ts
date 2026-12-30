import { withoutEntities } from '@brigadasos/nadeshiko-shared/ankiCards';
import { linesOf } from '@brigadasos/nadeshiko-shared/ankiScenes';
import { type AnkiNoteType, fillTemplate } from '@brigadasos/nadeshiko-shared/ankiTemplate';
import { packText } from '@brigadasos/nadeshiko-shared/packText';
import {
  type ImportedFile,
  type ImportedNote,
  type ImportedNoteType,
  MAX_FILE_NAME,
  MAX_NOTE_CHARS,
  MAX_NOTE_FILES,
  MAX_NOTE_TYPE_CHARS,
  MAX_NOTE_TYPES,
  MAX_TITLE,
  type NoteText,
  textOf,
} from '@brigadasos/nadeshiko-shared/studyImport';
import type { AnkiMedia } from '~/utils/ankiFile';

/**
 * How the cards of a deck look in Anki, for them to look the same here: the templates of its kinds of note, what each note
 * says, and the files that they name, which are found as our add-on finds them (`anki-addon/nadeshiko/files.py`).
 */

const QUOTED = `(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`;
/** Where a page says which file goes there. */
const LINKED = [
  ...['src', 'href', 'data', 'poster'].map((name) => new RegExp(`\\b${name}\\s*=\\s*${QUOTED}`, 'gi')),
  /url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s"')]+))/g,
];
const SPOKEN = /\[sound:([^\]\n]{1,300})\]/g;
/** The files of a template have an underscore before their name. A script or another file can name them in any way. */
const OF_TEMPLATE = /(?<![\p{L}\p{N}_.%-])_[\p{L}\p{N}_.-]+\.[a-z\d]{2,5}(?![\p{L}\p{N}_])/giu;
/** The ones of a template that name others by themselves. */
const WITH_NAMES = /^_.*\.(?:css|m?js|html|json)$/i;
const ELSEWHERE = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;

/** The file that an address of the page asks for, by the two ways to write its name. */
function filesAt(address: string): string[] {
  // The quotes of a style that is inside a tag are written as entities.
  const path =
    withoutEntities(address)
      .trim()
      .replace(/^(["'])(.*)\1$/, '$2')
      .split(/[?#]/)[0] ?? '';
  if (ELSEWHERE.test(path)) return [];
  try {
    return [path, decodeURIComponent(path)];
  } catch {
    // It has a % of its own.
    return [path];
  }
}

const addressesIn = (text: string): string[] =>
  LINKED.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match.slice(1).find(Boolean) ?? ''));

/** What a page with that inside may ask for. Some are not files, or not here. */
const namesIn = (texts: readonly string[]): string[] =>
  texts.flatMap((text) => [
    ...addressesIn(text).flatMap(filesAt),
    ...[...text.matchAll(SPOKEN)].map(([, name = '']) => withoutEntities(name).trim()),
    ...[...text.matchAll(OF_TEMPLATE)].map(([name]) => name),
  ]);

/** Finds the files that these texts name, with the ones that the styles and the scripts of a template bring by themselves. */
function fileFinder(media: AnkiMedia) {
  const inside = new Map<string, Promise<string[]>>();
  const broughtBy = (name: string): Promise<string[]> => {
    const named =
      inside.get(name) ??
      (async () => {
        const text = new TextDecoder().decode((await media.get(name)?.read()) ?? new Uint8Array());
        return /\.css$/i.test(name) ? namesIn([text]) : [...text.matchAll(OF_TEMPLATE)].map(([one]) => one);
      })();
    inside.set(name, named);
    return named;
  };

  return async (texts: readonly string[], most: number): Promise<ImportedFile[]> => {
    const found = new Map<string, ImportedFile>();
    const look = namesIn(texts);
    for (let name = look.shift(); name !== undefined && found.size < most; name = look.shift()) {
      const known = name.normalize('NFC');
      const file = known.length > MAX_FILE_NAME ? undefined : media.get(known);
      if (!file || found.has(known)) continue;
      found.set(known, [known, file.size]);
      if (WITH_NAMES.test(known)) look.push(...(await broughtBy(known)));
    }
    return [...found.values()];
  };
}

/** What a note says first, but for what is only a number while it says something else. */
export function titleOf(values: readonly string[]): string | undefined {
  let first: string | undefined;
  for (const value of values) {
    const text = textOf(linesOf(value).join(' '), MAX_TITLE);
    if (text && /\p{L}/u.test(text)) return text;
    first ??= text;
  }
  return first;
}

/** All the kinds of note have to fit in the request that begins an import. */
const MAX_TYPES_BYTES = 9_000_000;

/** The kinds of note that an import begins with: as many as fit in it. */
export function noteTypeList() {
  const types: ImportedNoteType[] = [];
  let room = MAX_TYPES_BYTES;
  return {
    types,
    /** The place that it has among them. None when it does not fit. */
    add(type: ImportedNoteType): number | undefined {
      const bytes = new TextEncoder().encode(JSON.stringify(type)).length;
      if (types.length >= MAX_NOTE_TYPES || type.data.length > MAX_NOTE_TYPE_CHARS || bytes > room) return undefined;
      room -= bytes;
      return types.push(type) - 1;
    },
  };
}

export interface NoteLooks {
  /** For the import to begin with. */
  types: ImportedNoteType[];
  /** The place of a kind of note among them. The cards of one that is not there look as ours do. */
  placeOf: (kind: string) => number | undefined;
  /** What a note of one of them says. Nothing when it is too long to come. */
  noteOf: (kind: string, values: readonly string[], tags: string) => Promise<ImportedNote | undefined>;
}

/** `media` are the files that there are, by their names. */
export async function noteLooks(
  kinds: ReadonlyArray<{ id: string; type: AnkiNoteType }>,
  media: AnkiMedia,
): Promise<NoteLooks> {
  const filesIn = fileFinder(media);
  const { types, add } = noteTypeList();
  const kept = new Map<string, { place: number; fields: string[]; asks: string[] }>();
  for (const { id, type } of kinds) {
    const { name, isCloze, css, fields, cards } = type;
    const data = await packText(JSON.stringify({ name, isCloze, css, fields, cards } satisfies AnkiNoteType));
    const templates = cards.flatMap((card) => (card ? [card.front, card.back] : []));
    const place = add({ name, data, files: await filesIn([css, ...templates], 10 * MAX_NOTE_FILES) });
    if (place === undefined) continue;
    kept.set(id, {
      place,
      fields: fields.map((field) => field.name),
      // `<img src="{{Picture}}">`: which file it is, only each note says.
      asks: [...new Set(addressesIn(templates.join('\n')).filter((address) => address.includes('{{')))],
    });
  }

  return {
    types,
    placeOf: (kind) => kept.get(kind)?.place,
    async noteOf(kind, values, tags) {
      const { fields = [], asks = [] } = kept.get(kind) ?? {};
      const data = await packText(JSON.stringify({ fields: [...values], tags } satisfies NoteText));
      if (data.length > MAX_NOTE_CHARS) return undefined;
      const said = new Map(fields.map((name, at) => [name, values[at] ?? '']));
      const asked = asks.map((address) => `src="${fillTemplate(address, said, { isBack: false })}"`);
      return { title: titleOf(values), data, files: await filesIn([...values, ...asked], MAX_NOTE_FILES) };
    },
  };
}
