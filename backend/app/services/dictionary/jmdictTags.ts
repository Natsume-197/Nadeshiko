/**
 * JMdict tag tables shared by word identification and Smart Search attribution.
 *
 * These used to be declared twice. `wordAttribution.ts` kept its own copy so a test that mocks
 * `@app/services/dictionary/identify` with only `identifyWord` would not crash while this module
 * initialised (3f9514db, #680). The copy then had to be "verified 1:1" by hand. Both callers import
 * this module, which those mocks do not replace.
 *
 * `POS_FAMILY_ORDER` is the bit order in `AttributionWord.flags` (bit 0 is `verb`). Bits 13..15 are
 * flags, so this list stays 13 entries.
 */

/** JMnedict's name types. A JMdict entry whose every sense is tagged with one of these is a name too: ~7,300
 * entries live in both dictionaries under the same ent_seq. */
export const NAME_TYPES = new Set([
  'char',
  'company',
  'creat',
  'dei',
  'doc',
  'ev',
  'fem',
  'fict',
  'given',
  'group',
  'leg',
  'masc',
  'myth',
  'obj',
  'organization',
  'oth',
  'person',
  'place',
  'product',
  'relig',
  'serv',
  'ship',
  'station',
  'surname',
  'unclass',
  'work',
]);

export const SEARCH_ONLY = new Set(['sK', 'sk']);
export const RARE = new Set(['rK', 'rk', 'oK', 'ok', 'iK', 'ik', 'io', 'ateji', 'gikun']);
/** Spellings that nobody writes today. 素晴らしい and 今日 are written every day, only their kanji are read in their own way. */
export const UNUSUAL: readonly string[] = [...RARE, ...SEARCH_ONLY].filter((tag) => tag !== 'ateji' && tag !== 'gikun');

/** Short token tags, in the bit order `AttributionWord.flags` uses. Bit 0 is the first entry. */
export const POS_FAMILY_ORDER = [
  'verb',
  'noun',
  'adj',
  'adv',
  'prt',
  'aux',
  'pron',
  'det',
  'conj',
  'intj',
  'pref',
  'suf',
  'exp',
] as const;

export type PosFamily = (typeof POS_FAMILY_ORDER)[number];

/** JMdict part-of-speech codes each short tag stands for. */
export const POS_FAMILIES: Record<PosFamily, (code: string) => boolean> = {
  verb: (c) => (/^v/.test(c) && c !== 'vt' && c !== 'vi') || c === 'aux-v',
  noun: (c) => /^n($|-)/.test(c) || c === 'num' || c === 'ctr',
  adj: (c) => /^adj-/.test(c) && c !== 'adj-pn',
  adv: (c) => /^adv/.test(c) || c === 'n-adv',
  prt: (c) => c === 'prt',
  aux: (c) => /^aux/.test(c) || c === 'cop',
  pron: (c) => c === 'pn',
  det: (c) => c === 'adj-pn',
  conj: (c) => c === 'conj',
  intj: (c) => c === 'int',
  pref: (c) => c === 'pref' || c === 'n-pref',
  suf: (c) => c === 'suf' || c === 'n-suf' || c === 'ctr',
  exp: (c) => c === 'exp',
};

const POS_FAMILY_SET: ReadonlySet<string> = new Set(POS_FAMILY_ORDER);

/** The predicate for a short token tag, or undefined when the tag is not one of ours. */
export function posFamily(tag: string): ((code: string) => boolean) | undefined {
  return POS_FAMILY_SET.has(tag) ? POS_FAMILIES[tag as PosFamily] : undefined;
}
