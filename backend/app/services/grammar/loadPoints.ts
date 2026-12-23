import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse } from 'yaml';
import type { GrammarRule, Pattern } from './matcher';

/*
 * Grammar points (task 57): one YAML file per point in `app/services/grammar/points/<level>/<slug>.yml`, and one
 * `_units.yml` per level naming its units. The lesson text is English only for now.
 *
 * Sentences are chosen from the point's matches, not written down: a structure row or a usage block names a regular
 * expression (`find`) and the lesson takes the best match whose sentence it fits. `pinned` public ids replace that
 * choice for a point whose rule is not precise enough (`examples: pinned`).
 */

export type GrammarLevel = 'N5' | 'N4' | 'N3' | 'N2' | 'N1' | 'NON_JLPT';

/** One piece of a structure formula: plain text, the joint of the grammar (`link`) or the point itself (`core`). */
export interface FormPart {
  t: string;
  g?: 'link' | 'core';
}

export interface StructureRow {
  attachesTo: string;
  form: FormPart[];
  /** Regular expression on the sentence: the row's example is the best match it fits. */
  find?: string;
}

export interface UsageBlock {
  heading: string;
  /** `{…}` marks grammar inside the text. */
  paragraphs: string[];
  /** One regular expression per example sentence shown after the block. */
  examples: string[];
}

export interface LinkedPoint {
  slug: string;
  pattern: string;
  meaning: string;
  level: GrammarLevel;
  difference: string;
}

export interface GrammarLessonText {
  meaning: string;
  summary: string;
  details: { category: string; attachesTo: string; register: string };
  structure: { standard: StructureRow[]; formal: StructureRow[] };
  usage: UsageBlock[];
  synonyms: LinkedPoint[];
  related: LinkedPoint[];
}

export interface GrammarPoint extends GrammarRule {
  level: GrammarLevel;
  unit: number;
  /** Position inside the unit, from 1. */
  order: number;
  pattern: string;
  /** Short English gloss: `text.meaning` on lessons, or a top-level `meaning` on search-only points. */
  meaning: string;
  /** False for a point that only exists as a search filter (te-iru: every 〜ている, the parent of ① and ②). */
  lesson: boolean;
  /** False when the rule is not precise enough to filter search by (〜ている ①, ~90 % in the pilot). */
  search: boolean;
  /** The point whose search the lesson's "all sentences" link opens, when not its own. */
  searchAs?: string;
  /** `auto`: the lesson picks examples from the matches; `pinned`: only the `pinned` sentences are shown. */
  examples: 'auto' | 'pinned';
  /** Segment public ids shown first in the lesson / never shown. */
  pinned: string[];
  hidden: string[];
  /** The lesson text; absent on a point that is only a search filter. */
  text: GrammarLessonText | null;
  /** Why the rule is shaped the way it is: what it leaves to other points. */
  notes?: string;
}

export interface GrammarUnit {
  level: GrammarLevel;
  number: number;
  title: string;
}

export const GRAMMAR_DATA_DIR = join(import.meta.dirname, 'points');

const LEVELS = new Set<GrammarLevel>(['N5', 'N4', 'N3', 'N2', 'N1', 'NON_JLPT']);

const fail = (where: string, what: string): never => {
  throw new Error(`${where}: ${what}`);
};

const isString = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

function checkRegex(source: unknown, where: string): string {
  if (!isString(source)) return fail(where, 'expected a regular expression');
  try {
    new RegExp(source, 'u');
  } catch {
    fail(where, `invalid regular expression ${source}`);
  }
  return source;
}

function parseForm(raw: unknown, where: string): FormPart[] {
  if (!Array.isArray(raw) || raw.length === 0) return fail(where, 'form is empty');
  return raw.map((part, i) => {
    const p = part as Partial<FormPart>;
    if (!isString(p.t)) fail(where, `form[${i}] has no text`);
    if (p.g !== undefined && p.g !== 'link' && p.g !== 'core') fail(where, `form[${i}].g must be link or core`);
    return { t: p.t as string, ...(p.g ? { g: p.g } : {}) };
  });
}

function parseRows(raw: unknown, where: string): StructureRow[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return fail(where, 'expected a list');
  return raw.map((row, i) => {
    const r = row as Partial<StructureRow>;
    const at = `${where}[${i}]`;
    if (!isString(r.attachesTo)) fail(at, 'missing attachesTo');
    return {
      attachesTo: r.attachesTo as string,
      form: parseForm(r.form, at),
      ...(r.find !== undefined ? { find: checkRegex(r.find, `${at}.find`) } : {}),
    };
  });
}

function parseLinked(raw: unknown, where: string): LinkedPoint[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return fail(where, 'expected a list');
  return raw.map((item, i) => {
    const l = item as Partial<LinkedPoint>;
    const at = `${where}[${i}]`;
    for (const key of ['slug', 'pattern', 'meaning', 'difference'] as const) {
      if (!isString(l[key])) fail(at, `missing ${key}`);
    }
    if (!l.level || !LEVELS.has(l.level)) fail(at, 'bad level');
    return l as LinkedPoint;
  });
}

function parseText(raw: Record<string, unknown>, where: string): GrammarLessonText {
  for (const key of ['meaning', 'summary'] as const) if (!isString(raw[key])) fail(where, `missing ${key}`);
  const details = (raw.details ?? {}) as Partial<GrammarLessonText['details']>;
  for (const key of ['category', 'attachesTo', 'register'] as const) {
    if (!isString(details[key])) fail(where, `details.${key} is missing`);
  }
  const structure = (raw.structure ?? {}) as { standard?: unknown; formal?: unknown };
  const standard = parseRows(structure.standard, `${where} structure.standard`);
  if (standard.length === 0) fail(where, 'structure.standard is empty');
  if (!Array.isArray(raw.usage) || raw.usage.length === 0) fail(where, 'usage is empty');
  const usage = (raw.usage as unknown[]).map((block, i) => {
    const b = block as Partial<UsageBlock>;
    const at = `${where} usage[${i}]`;
    if (!isString(b.heading)) fail(at, 'missing heading');
    if (!Array.isArray(b.paragraphs) || b.paragraphs.length === 0 || !b.paragraphs.every(isString)) {
      fail(at, 'paragraphs must be a non-empty list of text');
    }
    const examples = (b.examples ?? []) as unknown[];
    return {
      heading: b.heading as string,
      paragraphs: b.paragraphs as string[],
      examples: examples.map((e, j) => checkRegex(e, `${at}.examples[${j}]`)),
    };
  });
  return {
    meaning: raw.meaning as string,
    summary: raw.summary as string,
    details: details as GrammarLessonText['details'],
    structure: { standard, formal: parseRows(structure.formal, `${where} structure.formal`) },
    usage,
    synonyms: parseLinked(raw.synonyms, `${where} synonyms`),
    related: parseLinked(raw.related, `${where} related`),
  };
}

export function parseGrammarPoint(source: string, file: string): GrammarPoint {
  const raw = parse(source) as Record<string, unknown> & { rule?: { patterns?: Pattern[] } };
  const where = `grammar point ${file}`;
  if (!raw || typeof raw !== 'object') fail(where, 'not a mapping');
  if (!isString(raw.slug) || !/^[a-z0-9-]+$/.test(raw.slug)) fail(where, 'bad slug');
  const level = raw.level as GrammarLevel;
  if (!LEVELS.has(level)) fail(where, 'bad level');
  if (!isString(raw.pattern)) fail(where, 'missing pattern');
  if (!Number.isInteger(raw.unit) || (raw.unit as number) < 1) fail(where, 'unit must be a positive integer');
  if (!Number.isInteger(raw.order) || (raw.order as number) < 1) fail(where, 'order must be a positive integer');
  const patterns = raw.rule?.patterns;
  if (!Array.isArray(patterns) || patterns.length === 0) fail(where, 'rule.patterns is empty');
  for (const p of patterns as Pattern[]) {
    if (!Array.isArray(p.seq) || p.seq.length === 0) fail(where, 'a pattern has no seq');
    for (const key of ['inClause', 'notInClause'] as const) {
      const test = p[key];
      if (test !== undefined && (test === null || typeof test !== 'object' || Array.isArray(test))) {
        fail(where, `${key} must be a token test`);
      }
    }
  }
  const examples = ((raw.examples as string | undefined) ?? 'auto') as GrammarPoint['examples'];
  if (examples !== 'auto' && examples !== 'pinned') fail(where, 'examples must be auto or pinned');
  const lesson = (raw.lesson as boolean | undefined) ?? true;
  const search = (raw.search as boolean | undefined) ?? true;
  if (!lesson && !search) fail(where, 'neither a lesson nor a search filter');
  if (search && raw.searchAs !== undefined) fail(where, 'searchAs only makes sense with search: false');
  const pinned = (raw.pinned as unknown[] | undefined) ?? [];
  const hidden = (raw.hidden as unknown[] | undefined) ?? [];
  if (!pinned.every(isString) || !hidden.every(isString)) fail(where, 'pinned and hidden are segment public ids');
  if (examples === 'pinned' && lesson && pinned.length === 0) fail(where, 'examples: pinned needs pinned sentences');
  const text = lesson ? parseText(raw, where) : null;
  const meaning = text ? text.meaning : isString(raw.meaning) ? raw.meaning : '';
  return {
    slug: raw.slug as string,
    level,
    unit: raw.unit as number,
    order: raw.order as number,
    pattern: raw.pattern as string,
    meaning,
    patterns: patterns as Pattern[],
    lesson,
    search,
    ...(isString(raw.searchAs) ? { searchAs: raw.searchAs } : {}),
    examples,
    pinned: pinned as string[],
    hidden: hidden as string[],
    text,
    ...(isString(raw.notes) ? { notes: raw.notes } : {}),
  };
}

function yamlFiles(dir: string): string[] {
  const files: string[] = [];
  const walk = (d: string): void => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const path = join(d, entry.name);
      // Folders starting with `_` hold drafts and old formats, not points.
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('_')) walk(path);
      } else if (entry.name.endsWith('.yml')) files.push(path);
    }
  };
  walk(dir);
  return files;
}

const isUnitsFile = (path: string) => path.endsWith('_units.yml');
const levelOrder = (level: string) => (level === 'NON_JLPT' ? 5 : 5 - Number(level.slice(1)));

/** Every level's units, from its `_units.yml` (`- { number: 1, title: … }`). */
export function loadGrammarUnits(dir = GRAMMAR_DATA_DIR): GrammarUnit[] {
  const units: GrammarUnit[] = [];
  for (const file of yamlFiles(dir).filter(isUnitsFile)) {
    const level = relative(dir, file).split(/[\\/]/)[0]?.toUpperCase().replace(/-/g, '_') as GrammarLevel;
    if (!LEVELS.has(level)) fail(file, 'units file outside a level folder');
    const raw = parse(readFileSync(file, 'utf8')) as Array<{ number?: unknown; title?: unknown }>;
    if (!Array.isArray(raw)) fail(file, 'expected a list of units');
    for (const unit of raw) {
      if (!Number.isInteger(unit.number) || !isString(unit.title)) fail(file, 'each unit needs a number and a title');
      units.push({ level, number: unit.number as number, title: unit.title as string });
    }
  }
  return units.sort((a, b) => levelOrder(a.level) - levelOrder(b.level) || a.number - b.number);
}

/** Every point under `dir`, sorted by level (N5 first), unit and order. Slugs and positions must be unique. */
export function loadGrammarPoints(dir = GRAMMAR_DATA_DIR): GrammarPoint[] {
  const points = yamlFiles(dir)
    .filter((f) => !isUnitsFile(f))
    .map((f) => parseGrammarPoint(readFileSync(f, 'utf8'), relative(dir, f)));
  const seen = new Set<string>();
  const positions = new Set<string>();
  for (const p of points) {
    if (seen.has(p.slug)) throw new Error(`grammar point ${p.slug} is defined twice`);
    seen.add(p.slug);
    const position = `${p.level}/${p.unit}/${p.order}`;
    if (positions.has(position)) throw new Error(`grammar point ${p.slug}: position ${position} is taken`);
    positions.add(position);
  }
  for (const p of points) {
    if (p.searchAs === undefined) continue;
    const target = points.find((q) => q.slug === p.searchAs);
    if (!target?.search) throw new Error(`grammar point ${p.slug}: searchAs ${p.searchAs} is not a search filter`);
  }
  return points.sort((a, b) => levelOrder(a.level) - levelOrder(b.level) || a.unit - b.unit || a.order - b.order);
}
