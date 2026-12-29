import type { DataSource } from 'typeorm';
import type { SlimToken, TokenPart } from '@app/models/Segment';
import { combine, commonFirst, type Group, type Lexicon, loadLexicon } from './combine';
import { hasHanScript as hasKanji, toHiragana } from './combine/kana';
import { deconjugate } from './deconjugator';
import { type FuriganaPiece, type RubySegment, surfaceFurigana } from './furigana';
import { inflectionLabels } from './labels';
import { tokenPos } from './pos';
import { analyseSentences } from './preprocess';

/**
 * Nadeshiko's own parser (task 40, phase 3): Sudachi split mode B from the sidecar, combine stages checked against
 * our JMdict, furigana alignment over JmdictFurigana, and a rule-based
 * deconjugator for inflection chains. Produces the same `SlimToken` shape the current parser stores, so the word
 * card, search and Anki read either. Runs in shadow until it is switched on.
 */

/** `<revision>`: bump when output changes in a way stored rows should be reparsed for. */
export const NADESHIKO_PARSER_REVISION = 8;

type RubyEntry = {
  reading: string;
  segments: RubySegment[];
  /** Only a name reads like this. */
  name?: boolean;
};

const EMPTY_RUBIES: RubyEntry[] = [];
const FURIGANA_CACHE_MAX = 25_000;
const FURIGANA_CACHE_TTL_MS = 10 * 60 * 1000;

/** Two-generation bounded cache of `dict.furigana` rows per DataSource so bulk reparses avoid repeating queries for
 * common spellings while staying bounded in RAM and never leaking across mock DataSources in tests. */
interface FuriganaCache {
  createdAt: number;
  current: Map<string, RubyEntry[]>;
  previous: Map<string, RubyEntry[]>;
}

const furiganaCaches = new WeakMap<DataSource, FuriganaCache>();

function furiganaCacheFor(dataSource: DataSource): FuriganaCache {
  const now = Date.now();
  let cache = furiganaCaches.get(dataSource);
  if (!cache || now - cache.createdAt > FURIGANA_CACHE_TTL_MS) {
    cache = { createdAt: now, current: new Map(), previous: new Map() };
    furiganaCaches.set(dataSource, cache);
  }
  return cache;
}

function cacheGet(cache: FuriganaCache, key: string): RubyEntry[] | undefined {
  const hit = cache.current.get(key);
  if (hit !== undefined) return hit;
  const old = cache.previous.get(key);
  if (old !== undefined) {
    cacheSet(cache, key, old);
    return old;
  }
  return undefined;
}

function cacheSet(cache: FuriganaCache, key: string, value: RubyEntry[]): void {
  if (cache.current.size >= FURIGANA_CACHE_MAX) {
    cache.previous = cache.current;
    cache.current = new Map();
  }
  cache.current.set(key, value);
}

/** Drop the cached furigana entries for a DataSource, for tests or after a dictionary refresh. */
export function resetFuriganaCache(dataSource: DataSource): void {
  furiganaCaches.delete(dataSource);
}

/** The rubies of a spelling, the ones of its usual readings first and the names last. */
function usualFirst(rubies: RubyEntry[], spelling: string, lexicon: Lexicon): RubyEntry[] {
  const usual = commonFirst(lexicon.readingsOf(spelling)).flatMap((word) => word.kana);
  const place = ({ reading, name }: RubyEntry) => {
    const at = name ? -1 : usual.indexOf(toHiragana(reading));
    return at < 0 ? usual.length + Number(!!name) : at;
  };
  return rubies.toSorted((a, b) => place(a) - place(b));
}

/** Dictionary rubies per spelling, from `dict.furigana` (the most usual first). */
async function rubiesFor(
  dataSource: DataSource,
  spellings: string[],
  lexicon: Lexicon,
): Promise<Map<string, RubyEntry[]>> {
  const out = new Map<string, RubyEntry[]>();
  if (spellings.length === 0) return out;

  const cache = furiganaCacheFor(dataSource);
  const missing: string[] = [];
  for (const spelling of spellings) {
    const cached = cacheGet(cache, spelling);
    if (cached !== undefined) {
      if (cached.length > 0) out.set(spelling, cached);
    } else {
      missing.push(spelling);
    }
  }

  if (missing.length > 0) {
    const fetched = new Map<string, RubyEntry[]>();
    const rows: Array<RubyEntry & { text: string }> = await dataSource.query(
      `SELECT text, reading, segments, source <> 'jmdict-furigana' AS name FROM dict.furigana
        WHERE text = ANY($1::varchar[])
        ORDER BY text, name, reading`,
      [missing],
    );
    for (const row of rows) {
      const list = fetched.get(row.text) ?? [];
      list.push({ reading: row.reading, segments: row.segments, name: row.name });
      fetched.set(row.text, list);
    }
    for (const spelling of missing) {
      const entries = usualFirst(fetched.get(spelling) ?? EMPTY_RUBIES, spelling, lexicon);
      cacheSet(cache, spelling, entries);
      if (entries.length > 0) out.set(spelling, entries);
    }
  }
  return out;
}

/** How far a reading is from another: the part of its kana to change, so 0 for the same and 1 for any with nothing in
 * common. A dakuten counts as a kana: 杯, which is ばい after a number, is near はい. */
function readingDistance(reading: string, said: string): number {
  if (reading === said) return 0;
  const [from, to] = [reading.normalize('NFD'), said.normalize('NFD')];
  let row = Array.from({ length: to.length + 1 }, (_, j) => j);
  for (let i = 1; i <= from.length; i++) {
    const next = [i];
    for (let j = 1; j <= to.length; j++) {
      const swap = (row[j - 1] as number) + (from[i - 1] === to[j - 1] ? 0 : 1);
      next.push(Math.min(swap, (row[j] as number) + 1, (next[j - 1] as number) + 1));
    }
    row = next;
  }
  return (row[to.length] as number) / Math.max(from.length, to.length);
}

/**
 * The furigana of a group: the dictionary ruby that spells what the sentence reads. A spelling has many (お前 is also
 * おまい, 口 also く, 来る also きたる), and one that only starts like the reading may say another word.
 */
function groupFurigana(group: Group, candidates: readonly RubyEntry[], trailing: string): FuriganaPiece[] | undefined {
  const read = toHiragana(group.r);
  const said = (pieces: FuriganaPiece[]) => toHiragana(pieces.map((piece) => piece.r ?? piece.t).join(''));

  const rubies = candidates.flatMap(({ segments, name }) => {
    const pieces = surfaceFurigana(group.s, { rubies: [segments], trailing });
    return pieces ? [{ pieces, name, distance: readingDistance(said(pieces), read) }] : [];
  });
  const same = rubies.find(({ distance }) => distance === 0);
  if (same) return same.pieces;

  const own = !hasKanji(group.r) ? surfaceFurigana(group.s, { reading: group.r, trailing }) : undefined;
  // The dictionary only writes the plain form, and 汚え (きたねえ) no longer reads like 汚い.
  if (own && (rubies.length === 0 || (group.kind === 'inflected' && said(own) === read))) return own;
  // Otherwise our reading may be the one that is off (数日 read そうじつ), so the nearest word that the dictionary has.
  const words = rubies.some(({ name }) => !name) ? rubies.filter(({ name }) => !name) : rubies;
  return words.toSorted((a, b) => a.distance - b.distance)[0]?.pieces;
}

/**
 * A sentence split once for its tokens. The parser counts offsets in code points (Sudachi and `preprocess` both do),
 * but every reader of a token's `b`/`e` slices the JavaScript string, which counts UTF-16 units: 𠮟 or an emoji is one
 * code point and two units. `utf16[i]` is where code point `i` starts, so offsets are converted once, here.
 */
export interface SentenceText {
  chars: readonly string[];
  utf16: readonly number[];
}

export function sentenceText(text: string): SentenceText {
  const chars = [...text];
  const utf16 = [0];
  for (const char of chars) utf16.push((utf16.at(-1) as number) + char.length);
  return { chars, utf16 };
}

/** The finer pieces inside a token: its Sudachi morphemes when it groups several, else that morpheme's A units. */
function partsOf(group: Group, at: (point: number) => number): TokenPart[] | undefined {
  const pieces = group.members.length > 1 ? group.members : (group.members[0]?.a ?? []);
  if (pieces.length <= 1) return undefined;
  return pieces.map((piece) => ({ s: piece.s, b: at(piece.b), e: at(piece.e) }));
}

export function toSlimToken(
  group: Group,
  /** The sentence, or {@link sentenceText} of it (split once per sentence by the caller). */
  sentence: string | SentenceText,
  rubies: Map<string, Array<{ reading: string; segments: RubySegment[] }>>,
): SlimToken {
  const text = typeof sentence === 'string' ? sentenceText(sentence) : sentence;
  // Offsets past the sentence (never expected) are kept as they are rather than turned into NaN.
  const at = (point: number) => text.utf16[point] ?? point;
  const pos = tokenPos(group.pos, group.kind, group.d);
  const token: SlimToken = {
    s: group.s,
    d: group.d || group.s,
    // Symbols read as themselves, as the current parser stores them.
    r: pos.posLabel === 'Symbol' || !group.r ? group.s : group.r,
    b: at(group.b),
    e: at(group.e),
    p: pos.p,
    kind: group.kind,
    posLabel: pos.posLabel,
  };
  if (pos.pt) token.pt = pos.pt;

  const parts = partsOf(group, at);
  if (parts) token.parts = parts;

  if (hasKanji(group.s)) {
    const candidates = [...(rubies.get(group.d) ?? []), ...(group.n !== group.d ? (rubies.get(group.n) ?? []) : [])];
    const trailing = text.chars.slice(group.e, group.e + 3).join('');
    const f = groupFurigana(group, candidates, trailing);
    if (f) token.f = f;
  }

  // Any conjugated group, expressions too (手に入って, だったら): the chain is what the card prints.
  if (group.deconjugation && group.kind !== 'symbol') {
    const labels = inflectionLabels(group.deconjugation.process, group.s);
    // The base is the verb the chain ends at (勉強する for 勉強した, whose lemma is the noun 勉強).
    if (labels.length > 0) token.inflection = { labels, base: group.deconjugation.text || token.d };
  }
  return token;
}

/** One token array per input, in input order; a sentence with nothing in it is an empty array. */
export async function parseWithNadeshiko(dataSource: DataSource, texts: string[]): Promise<SlimToken[][]> {
  if (texts.length === 0) return [];
  const [morphemes, lexicon] = await Promise.all([analyseSentences(texts, 'B'), loadLexicon(dataSource)]);
  const sentences = morphemes.map((list) => combine(list, { lexicon, deconjugate }));

  const spellings = new Set<string>();
  for (const groups of sentences) {
    for (const group of groups) {
      if (!hasKanji(group.s)) continue;
      spellings.add(group.d);
      if (group.n) spellings.add(group.n);
    }
  }
  const rubies = await rubiesFor(dataSource, [...spellings], lexicon);

  return sentences.map((groups, index) => {
    const text = sentenceText(texts[index] ?? '');
    return groups.filter((group) => group.s !== '').map((group) => toSlimToken(group, text, rubies));
  });
}
