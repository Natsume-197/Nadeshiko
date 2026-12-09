import type { DataSource } from 'typeorm';
import { logger } from '@config/log';
import { inTransaction, insertChunks } from './import/db';

/**
 * Derivation families for i+N (`dict.word_derivation`): a reader who knows 約束 can read お約束, who knows 見る can
 * read 見れる, who knows 食べる can read 食べ過ぎる. JMdict lists those as words of their own, so without the link a
 * sentence with one of them reads as one word harder than it is.
 *
 * A link is made in three steps:
 * 1. A grammar rule turns a base form into a candidate (`強い` → `強さ`) and the candidate must be a form of another
 *    entry with the part of speech the rule produces.
 * 2. Both spellings must agree: a base with kanji links only to an entry its kanji form and its reading both reach
 *    (強い/つよい → 強さ/つよさ), so a homograph never links by its reading alone. A kana-only base links only to a
 *    kana-only entry.
 * 3. The meanings must agree: the derived word's first sense, and at least half of its senses, share a content word
 *    with the base's meanings or read as the rule predicts ("too ...", "can ..."). That keeps 見る目 ("an eye for")
 *    and other lexicalised words out.
 *
 * Links go one way, base to derived: knowing お約束 says little about 約束 on its own.
 */

/** Stable ids written to `dict.word_derivation.category`. */
export const DERIVATION_CATEGORY = {
  SA_NOMINAL: 1,
  GE_ADJECTIVE: 2,
  MI_NOMINAL: 3,
  GARU: 4,
  SOU: 5,
  KU_ADVERB: 6,
  NA_SA_NOMINAL: 7,
  NI_ADVERB: 8,
  POTENTIAL: 9,
  MASU_STEM_NOUN: 10,
  ME_MODERATE: 11,
  SUGIRU: 12,
  PPOI: 13,
  GACHI: 14,
  GIMI: 15,
  GARI: 16,
  CAUSATIVE_DOUBLET: 17,
  ZURU_JIRU: 18,
  LEXICAL_PASSIVE: 19,
  HONORIFIC_PREFIX: 20,
  TE_ADVERB: 21,
  MA_INTENSIFIER: 22,
  CLASSICAL_ADJECTIVE: 23,
  /** 見る → 見れる: the colloquial potential of an ichidan verb, a JMdict entry of its own. */
  RA_NUKI_POTENTIAL: 27,
  /** 約束 → 約束通り / 約束どおり: "as N said". */
  TOORI: 28,
} as const;

export type DerivationCategory = (typeof DERIVATION_CATEGORY)[keyof typeof DERIVATION_CATEGORY];

const GODAN_POS = ['v5u', 'v5k', 'v5g', 'v5s', 'v5t', 'v5n', 'v5b', 'v5m', 'v5r', 'v5aru', 'v5k-s', 'v5u-s', 'v5r-i'];
const ICHIDAN_POS = ['v1', 'v1-s'];
const ANY_VERB_POS = [...GODAN_POS, ...ICHIDAN_POS];
const I_ADJ_POS = ['adj-i', 'adj-ix'];
const NOUN_LIKE = ['n', 'adj-na'];

const GODAN_ENDING: Readonly<Record<string, string>> = {
  v5u: 'う',
  'v5u-s': 'う',
  v5k: 'く',
  'v5k-s': 'く',
  v5g: 'ぐ',
  v5s: 'す',
  v5t: 'つ',
  v5n: 'ぬ',
  v5b: 'ぶ',
  v5m: 'む',
  v5r: 'る',
  'v5r-i': 'る',
  v5aru: 'る',
};
const POTENTIAL_ROW: Readonly<Record<string, string>> = {
  う: 'え',
  つ: 'て',
  る: 'れ',
  む: 'め',
  ぶ: 'べ',
  ぬ: 'ね',
  く: 'け',
  ぐ: 'げ',
  す: 'せ',
};
const MASU_ROW: Readonly<Record<string, string>> = {
  う: 'い',
  つ: 'ち',
  る: 'り',
  む: 'み',
  ぶ: 'び',
  ぬ: 'に',
  く: 'き',
  ぐ: 'ぎ',
  す: 'し',
};
const MIZENKEI_ROW: Readonly<Record<string, string>> = {
  う: 'わ',
  つ: 'た',
  る: 'ら',
  む: 'ま',
  ぶ: 'ば',
  ぬ: 'な',
  く: 'か',
  ぐ: 'が',
  す: 'さ',
};
const TE_ENDING: Readonly<Record<string, string>> = {
  う: 'って',
  つ: 'って',
  る: 'って',
  む: 'んで',
  ぶ: 'んで',
  ぬ: 'んで',
  く: 'いて',
  ぐ: 'いで',
  す: 'して',
};

type Transform = (pos: ReadonlySet<string>, text: string, kanji: boolean) => string[];

interface Rule {
  category: DerivationCategory;
  basePos: readonly string[];
  derivedPos: readonly string[];
  transform: Transform;
  /** Meanings a derived sense may read as instead of sharing a word with the base ("too ...", "can ..."). */
  expects: readonly string[];
}

const overlaps = (pos: ReadonlySet<string>, tags: readonly string[]): boolean => tags.some((tag) => pos.has(tag));

function adjStem(pos: ReadonlySet<string>, text: string): string[] {
  return overlaps(pos, I_ADJ_POS) && text.length >= 2 && text.endsWith('い') ? [text.slice(0, -1)] : [];
}

function masuStem(pos: ReadonlySet<string>, text: string): string[] {
  if (text.length < 2) return [];
  const out: string[] = [];
  const last = text.slice(-1);
  for (const tag of pos) {
    const ending = GODAN_ENDING[tag];
    const row = ending ? MASU_ROW[ending] : undefined;
    if (ending && last === ending && row) out.push(text.slice(0, -1) + row);
    else if (ICHIDAN_POS.includes(tag) && last === 'る') out.push(text.slice(0, -1));
  }
  return out;
}

const stemForSuffix = (pos: ReadonlySet<string>, text: string): string[] => [
  ...masuStem(pos, text),
  ...adjStem(pos, text),
];

function godanShift(pos: ReadonlySet<string>, text: string, row: Readonly<Record<string, string>>): string[] {
  if (text.length < 2) return [];
  const out: string[] = [];
  for (const tag of pos) {
    const ending = GODAN_ENDING[tag];
    const shifted = ending ? row[ending] : undefined;
    if (ending && shifted && text.endsWith(ending)) out.push(text.slice(0, -1) + shifted);
  }
  return out;
}

function teForm(pos: ReadonlySet<string>, text: string): string[] {
  if (text.length < 2) return [];
  const out: string[] = [];
  for (const tag of pos) {
    if (ICHIDAN_POS.includes(tag) && text.endsWith('る')) {
      out.push(`${text.slice(0, -1)}て`);
      continue;
    }
    const ending = GODAN_ENDING[tag];
    if (!ending || !text.endsWith(ending)) continue;
    if (ending === 'く' && (text.endsWith('行く') || text === 'いく')) out.push(`${text.slice(0, -1)}って`);
    else {
      const te = TE_ENDING[ending];
      if (te) out.push(text.slice(0, -1) + te);
    }
  }
  return out;
}

const suffix = (stems: string[], end: string): string[] => stems.map((stem) => stem + end);

export const DERIVATION_RULES: readonly Rule[] = [
  {
    category: DERIVATION_CATEGORY.SA_NOMINAL,
    basePos: I_ADJ_POS,
    derivedPos: ['n'],
    transform: (pos, text) => suffix(adjStem(pos, text), 'さ'),
    expects: ['-ness', 'degree of', 'extent'],
  },
  {
    category: DERIVATION_CATEGORY.NA_SA_NOMINAL,
    basePos: ['adj-na'],
    derivedPos: ['n'],
    transform: (_pos, text) => [`${text}さ`],
    expects: ['-ness', 'degree of', 'extent'],
  },
  {
    category: DERIVATION_CATEGORY.GE_ADJECTIVE,
    basePos: I_ADJ_POS,
    derivedPos: ['adj-na', 'n'],
    transform: (pos, text) => suffix(adjStem(pos, text), 'げ'),
    expects: ['look', 'seem', 'appear', '-ly'],
  },
  {
    category: DERIVATION_CATEGORY.MI_NOMINAL,
    basePos: I_ADJ_POS,
    derivedPos: ['n'],
    transform: (pos, text) => suffix(adjStem(pos, text), 'み'),
    expects: ['-ness', 'quality of', 'sense of'],
  },
  {
    category: DERIVATION_CATEGORY.GARU,
    basePos: [...I_ADJ_POS, 'n', 'adj-na'],
    derivedPos: ['v5r'],
    transform: (pos, text) => [
      ...suffix(adjStem(pos, text), 'がる'),
      ...(overlaps(pos, NOUN_LIKE) ? [`${text}がる`] : []),
    ],
    expects: ['to feel', 'to act', 'to show signs', 'person who'],
  },
  {
    category: DERIVATION_CATEGORY.GARI,
    basePos: I_ADJ_POS,
    derivedPos: ['n'],
    transform: (pos, text) => suffix(adjStem(pos, text), 'がり'),
    expects: ['person who', 'sensitive to', 'to feel'],
  },
  {
    category: DERIVATION_CATEGORY.SOU,
    basePos: I_ADJ_POS,
    derivedPos: ['adj-na', 'n'],
    transform: (pos, text) => suffix(adjStem(pos, text), 'そう'),
    expects: ['look', 'seem', 'appear'],
  },
  {
    category: DERIVATION_CATEGORY.KU_ADVERB,
    basePos: I_ADJ_POS,
    derivedPos: ['adv', 'adv-to'],
    transform: (pos, text) => suffix(adjStem(pos, text), 'く'),
    expects: ['-ly', 'in a '],
  },
  {
    category: DERIVATION_CATEGORY.NI_ADVERB,
    basePos: ['adj-na'],
    derivedPos: ['adv', 'adv-to'],
    transform: (_pos, text) => [`${text}に`],
    expects: ['-ly', 'in a '],
  },
  {
    category: DERIVATION_CATEGORY.ME_MODERATE,
    basePos: I_ADJ_POS,
    derivedPos: ['n', 'adj-no', 'adj-na', 'n-suf'],
    transform: (pos, text) => suffix(adjStem(pos, text), 'め'),
    expects: ['somewhat', 'rather', '-ish', 'slight'],
  },
  {
    category: DERIVATION_CATEGORY.POTENTIAL,
    basePos: GODAN_POS,
    derivedPos: ['v1'],
    transform: (pos, text) => suffix(godanShift(pos, text, POTENTIAL_ROW), 'る'),
    expects: ['can ', 'able to', '-able', 'possib'],
  },
  {
    category: DERIVATION_CATEGORY.RA_NUKI_POTENTIAL,
    basePos: ICHIDAN_POS,
    derivedPos: ['v1'],
    transform: (pos, text) =>
      overlaps(pos, ICHIDAN_POS) && text.length >= 2 && text.endsWith('る') ? [`${text.slice(0, -1)}れる`] : [],
    expects: ['can ', 'able to', '-able', 'possib'],
  },
  {
    category: DERIVATION_CATEGORY.MASU_STEM_NOUN,
    basePos: ANY_VERB_POS,
    derivedPos: ['n'],
    transform: (pos, text) => masuStem(pos, text),
    expects: [],
  },
  {
    category: DERIVATION_CATEGORY.SUGIRU,
    basePos: [...ANY_VERB_POS, ...I_ADJ_POS],
    derivedPos: ['v1', 'n'],
    transform: (pos, text, kanji) =>
      stemForSuffix(pos, text).flatMap((stem) =>
        kanji ? [`${stem}過ぎる`, `${stem}過ぎ`, `${stem}すぎる`, `${stem}すぎ`] : [`${stem}すぎる`, `${stem}すぎ`],
      ),
    expects: ['too ', 'excess', 'over'],
  },
  {
    category: DERIVATION_CATEGORY.PPOI,
    basePos: [...ANY_VERB_POS, ...I_ADJ_POS, 'n', 'adj-na'],
    derivedPos: ['adj-i'],
    transform: (pos, text) => [
      ...suffix(stemForSuffix(pos, text), 'っぽい'),
      ...(overlaps(pos, NOUN_LIKE) ? [`${text}っぽい`] : []),
    ],
    expects: ['-ish', '-like', 'tend', 'apt to'],
  },
  {
    category: DERIVATION_CATEGORY.GACHI,
    basePos: [...ANY_VERB_POS, 'n'],
    derivedPos: ['adj-na', 'n', 'n-suf', 'adj-no'],
    transform: (pos, text, kanji) =>
      [...stemForSuffix(pos, text), ...(pos.has('n') ? [text] : [])].flatMap((stem) =>
        kanji ? [`${stem}がち`, `${stem}勝ち`] : [`${stem}がち`],
      ),
    expects: ['apt to', 'tend', 'prone', 'often'],
  },
  {
    category: DERIVATION_CATEGORY.GIMI,
    basePos: [...ANY_VERB_POS, 'n'],
    derivedPos: ['n-suf', 'n', 'adj-na', 'adj-no'],
    transform: (pos, text, kanji) =>
      [...stemForSuffix(pos, text), ...(pos.has('n') ? [text] : [])].map((stem) =>
        kanji ? `${stem}気味` : `${stem}ぎみ`,
      ),
    expects: ['touch of', 'slight', '-ish', 'feeling'],
  },
  {
    category: DERIVATION_CATEGORY.LEXICAL_PASSIVE,
    basePos: GODAN_POS,
    derivedPos: ['v1'],
    transform: (pos, text) => suffix(godanShift(pos, text, MIZENKEI_ROW), 'れる'),
    expects: ['to be ', 'being '],
  },
  {
    category: DERIVATION_CATEGORY.HONORIFIC_PREFIX,
    basePos: ['n', 'adj-na', 'vs'],
    derivedPos: ['n', 'adj-na', 'exp'],
    transform: (_pos, text, kanji) => (kanji ? [`お${text}`, `ご${text}`, `御${text}`] : [`お${text}`, `ご${text}`]),
    expects: ['honorific', 'polite', 'hon.', 'pol.'],
  },
  {
    category: DERIVATION_CATEGORY.TE_ADVERB,
    basePos: ANY_VERB_POS,
    derivedPos: ['adv', 'adv-to', 'exp', 'conj'],
    transform: (pos, text) => teForm(pos, text),
    expects: ['-ly', 'in a '],
  },
  {
    category: DERIVATION_CATEGORY.MA_INTENSIFIER,
    basePos: [...I_ADJ_POS, 'n'],
    derivedPos: ['n', 'adj-na', 'adj-no'],
    transform: (pos, text, kanji) =>
      [...adjStem(pos, text), ...(pos.has('n') ? [text] : [])].map((stem) => (kanji ? `真っ${stem}` : `まっ${stem}`)),
    expects: ['pure', 'complete', 'dead ', 'deep', 'bright'],
  },
  {
    category: DERIVATION_CATEGORY.CAUSATIVE_DOUBLET,
    basePos: ['v1'],
    derivedPos: ['v5s'],
    transform: (_pos, text) => (text.length > 2 && text.endsWith('せる') ? [`${text.slice(0, -2)}す`] : []),
    expects: ['to make', 'to let', 'to have '],
  },
  {
    category: DERIVATION_CATEGORY.ZURU_JIRU,
    basePos: ['v1'],
    derivedPos: ['vz'],
    transform: (_pos, text) => (text.length > 2 && text.endsWith('じる') ? [`${text.slice(0, -2)}ずる`] : []),
    expects: [],
  },
  {
    category: DERIVATION_CATEGORY.CLASSICAL_ADJECTIVE,
    basePos: I_ADJ_POS,
    derivedPos: ['adj-f', 'adj-pn', 'adj-nari', 'adj-ku', 'adj-shiku'],
    transform: (pos, text) => suffix(adjStem(pos, text), 'き'),
    expects: ['archaic', 'literary'],
  },
  {
    category: DERIVATION_CATEGORY.TOORI,
    basePos: ['n', 'vs'],
    derivedPos: ['adv', 'adj-no', 'n', 'n-adv'],
    transform: (_pos, text, kanji) => (kanji ? [`${text}通り`, `${text}どおり`] : [`${text}どおり`]),
    expects: ['in accordance', 'according to', 'as ', 'exactly'],
  },
];

/**
 * What a reader turns on or off in My Vocabulary, one switch per family of rules. Off by default: the families whose
 * derived words most often took a meaning of their own (動く → 動き "movement", but 開く → 開き "difference"; 振る →
 * 振られる "to be dumped"; 至る → 至って "extremely"; literary き forms).
 */
export const DERIVATION_GROUPS = [
  { key: 'honorific', base: '茶', derived: 'お茶', categories: [20], byDefault: true },
  { key: 'potential', base: '読む', derived: '読める', categories: [9, 27], byDefault: true },
  { key: 'nominal', base: '強い', derived: '強さ', categories: [1, 7, 3], byDefault: true },
  { key: 'adverbs', base: '詳しい', derived: '詳しく', categories: [6, 8], byDefault: true },
  { key: 'appearance', base: '安い', derived: '安っぽい', categories: [2, 5, 13], byDefault: true },
  { key: 'feelings', base: '怖い', derived: '怖がる', categories: [4, 16], byDefault: true },
  { key: 'degree', base: '食べる', derived: '食べすぎる', categories: [11, 12], byDefault: true },
  { key: 'tendency', base: '遅れる', derived: '遅れがち', categories: [14, 15], byDefault: true },
  { key: 'intensifier', base: '白い', derived: '真っ白', categories: [22], byDefault: true },
  { key: 'toori', base: '約束', derived: '約束通り', categories: [28], byDefault: true },
  { key: 'doublets', base: '感じる', derived: '感ずる', categories: [17, 18], byDefault: true },
  { key: 'masuStem', base: '動く', derived: '動き', categories: [10], byDefault: false },
  { key: 'passive', base: '選ぶ', derived: '選ばれる', categories: [19], byDefault: false },
  { key: 'teAdverb', base: '極める', derived: '極めて', categories: [21], byDefault: false },
  { key: 'classical', base: '良い', derived: '良き', categories: [23], byDefault: false },
] as const satisfies ReadonlyArray<{
  key: string;
  base: string;
  derived: string;
  categories: readonly number[];
  byDefault: boolean;
}>;

export type DerivationGroupKey = (typeof DERIVATION_GROUPS)[number]['key'];

export const DERIVATION_GROUP_KEYS: ReadonlySet<string> = new Set(DERIVATION_GROUPS.map((group) => group.key));

/** The groups a reader has on: their saved choice, or the defaults when they never chose (`null`). */
export function effectiveDerivationGroups(saved: readonly string[] | null | undefined): DerivationGroupKey[] {
  if (!saved) return DERIVATION_GROUPS.filter((group) => group.byDefault).map((group) => group.key);
  return DERIVATION_GROUPS.filter((group) => saved.includes(group.key)).map((group) => group.key);
}

/** The rule categories behind a set of groups. */
export function derivationCategoriesFor(groups: readonly string[]): Set<number> {
  const categories = new Set<number>();
  for (const group of DERIVATION_GROUPS) {
    if (groups.includes(group.key)) for (const category of group.categories) categories.add(category);
  }
  return categories;
}

/** A JMdict word as the builder sees it. */
export interface DerivationWord {
  id: number;
  forms: ReadonlyArray<{ text: string; kana: boolean }>;
  /** Parts of speech of its English senses. */
  pos: ReadonlySet<string>;
}

export interface DerivationPair {
  baseId: number;
  derivedId: number;
  category: DerivationCategory;
}

const hasKanjiForm = (word: DerivationWord): boolean => word.forms.some((form) => !form.kana);

/** Every rule-and-spelling candidate (steps 1 and 2 of the file comment); meanings are checked afterwards. */
export function generateDerivationCandidates(words: ReadonlyMap<number, DerivationWord>): DerivationPair[] {
  const index = new Map<string, Array<{ id: number; kana: boolean }>>();
  for (const word of words.values()) {
    for (const form of word.forms) {
      let list = index.get(form.text);
      if (!list) {
        list = [];
        index.set(form.text, list);
      }
      list.push({ id: word.id, kana: form.kana });
    }
  }

  const seen = new Set<string>();
  const pairs: DerivationPair[] = [];
  for (const rule of DERIVATION_RULES) {
    for (const word of words.values()) {
      if (!overlaps(word.pos, rule.basePos)) continue;
      const side = (kana: boolean): Set<number> => {
        const hits = new Set<number>();
        for (const form of word.forms) {
          if (form.kana !== kana) continue;
          for (const candidate of rule.transform(word.pos, form.text, !kana)) {
            if (candidate === form.text) continue;
            for (const match of index.get(candidate) ?? []) {
              if (match.kana !== kana || match.id === word.id) continue;
              const target = words.get(match.id);
              if (target && overlaps(target.pos, rule.derivedPos)) hits.add(match.id);
            }
          }
        }
        return hits;
      };
      const kanaHits = side(true);
      if (kanaHits.size === 0) continue;
      const baseHasKanji = hasKanjiForm(word);
      const kanjiHits = baseHasKanji ? side(false) : null;
      for (const targetId of kanaHits) {
        const target = words.get(targetId);
        if (!target) continue;
        if (kanjiHits ? !kanjiHits.has(targetId) : hasKanjiForm(target)) continue;
        const key = `${word.id}:${targetId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.push({ baseId: word.id, derivedId: targetId, category: rule.category });
      }
    }
  }
  return pairs;
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'onto',
  'one',
  'ones',
  "one's",
  'someone',
  'something',
  'somebody',
  'etc',
  'esp',
  'usu',
  'used',
  'use',
  'make',
  'made',
  'become',
  'becoming',
  'have',
  'has',
  'having',
  'his',
  'her',
  'their',
  'its',
  'not',
  'but',
  'who',
  'which',
  'when',
  'such',
  'also',
  'very',
  'more',
  'most',
  'each',
  'other',
  'another',
  'person',
  'thing',
  'state',
  'being',
  'about',
  'over',
  'out',
  'off',
  'all',
  'any',
  'may',
  'can',
  'will',
  'would',
]);
const STEM_SUFFIXES = [
  'iness',
  'ness',
  'ality',
  'ility',
  'ity',
  'ance',
  'ence',
  'ment',
  'tion',
  'sion',
  'ing',
  'ers',
  'er',
  'ed',
  'es',
  's',
  'ly',
  'al',
];

function stem(token: string): string {
  for (const end of STEM_SUFFIXES) {
    if (token.length - end.length >= 3 && token.endsWith(end)) return token.slice(0, -end.length);
  }
  return token;
}

/** Content-word stems of one gloss: "brightness" and "bright" meet as `bright`. */
export function glossStems(gloss: string): string[] {
  return gloss
    .toLowerCase()
    .split(/[\s,;.()'"\-/:!?’“”]+/)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token))
    .map(stem);
}

/**
 * Step 3: whether the derived word means what its base and the rule predict. Its first sense must be covered and so
 * must at least half of its senses; a sense is covered when it shares a content word with the base's meanings or
 * reads as the rule predicts.
 */
export function meaningsAgree(
  baseSenses: readonly (readonly string[])[],
  derivedSenses: readonly (readonly string[])[],
  category: DerivationCategory,
): boolean {
  const senses = derivedSenses.filter((glosses) => glosses.length > 0);
  if (senses.length === 0) return false;
  const vocabulary = new Set(baseSenses.flatMap((glosses) => glosses.flatMap(glossStems)));
  const expects = DERIVATION_RULES.find((rule) => rule.category === category)?.expects ?? [];
  const covered = senses.map((glosses) =>
    glosses.some(
      (gloss) =>
        expects.some((phrase) => gloss.toLowerCase().includes(phrase)) ||
        glossStems(gloss).some((token) => vocabulary.has(token)),
    ),
  );
  const count = covered.filter(Boolean).length;
  return covered[0] === true && count * 2 >= senses.length;
}

/** Words read per page while loading the dictionary. */
const PAGE_WORDS = 20_000;
const WRITE_BATCH = 5_000;

async function loadWords(dataSource: DataSource): Promise<Map<number, DerivationWord>> {
  const words = new Map<number, DerivationWord>();
  let after = 0;
  for (;;) {
    const rows: Array<{ id: number; texts: string[]; kana: boolean[]; pos: string[] | null }> = await dataSource.query(
      `SELECT w.id,
              array_agg(f.text ORDER BY f.idx) AS texts,
              array_agg(f.kana ORDER BY f.idx) AS kana,
              (SELECT array_agg(DISTINCT p) FROM dict.sense s, unnest(s.pos) p
                WHERE s.word_id = w.id AND s.lang = 'eng') AS pos
         FROM dict.word w
         JOIN dict.form f ON f.word_id = w.id AND f.active
        WHERE w.source = 'jmdict' AND w.active AND w.id > $1
        GROUP BY w.id
        ORDER BY w.id
        LIMIT $2`,
      [after, PAGE_WORDS],
    );
    if (rows.length === 0) break;
    for (const row of rows) {
      words.set(row.id, {
        id: row.id,
        forms: row.texts.map((text, i) => ({ text, kana: row.kana[i] === true })),
        pos: new Set(row.pos ?? []),
      });
    }
    after = rows[rows.length - 1]?.id ?? after;
  }
  return words;
}

async function loadSenses(dataSource: DataSource, ids: readonly number[]): Promise<Map<number, string[][]>> {
  const senses = new Map<number, string[][]>();
  for (let i = 0; i < ids.length; i += PAGE_WORDS) {
    const rows: Array<{ word_id: number; glosses: Array<{ text: string }> }> = await dataSource.query(
      `SELECT word_id, glosses FROM dict.sense WHERE lang = 'eng' AND word_id = ANY($1::int[]) ORDER BY word_id, idx`,
      [ids.slice(i, i + PAGE_WORDS)],
    );
    for (const row of rows) {
      let list = senses.get(row.word_id);
      if (!list) {
        list = [];
        senses.set(row.word_id, list);
      }
      list.push((row.glosses ?? []).map((gloss) => gloss.text));
    }
  }
  return senses;
}

/** A godan→eru pair whose target is intransitive against a transitive base, with no "can" in it, is a transitivity
 * pair (育つ/育てる), not a potential. */
function isTransitivityPair(
  base: DerivationWord,
  derived: DerivationWord,
  derivedSenses: readonly string[][],
): boolean {
  if (!derived.pos.has('vi') || !base.pos.has('vt')) return false;
  return !derivedSenses.some((glosses) => glosses.some((gloss) => /can |able/i.test(gloss)));
}

/** Every derivation pair that passes all three steps. Exported for the build and its tests. */
export async function computeDerivations(dataSource: DataSource): Promise<DerivationPair[]> {
  const words = await loadWords(dataSource);
  const candidates = generateDerivationCandidates(words);
  const ids = [...new Set(candidates.flatMap((pair) => [pair.baseId, pair.derivedId]))];
  const senses = await loadSenses(dataSource, ids);

  const potentials = new Set(
    candidates
      .filter((pair) => pair.category === DERIVATION_CATEGORY.POTENTIAL)
      .map((pair) => `${Math.min(pair.baseId, pair.derivedId)}:${Math.max(pair.baseId, pair.derivedId)}`),
  );
  return candidates.filter((pair) => {
    const base = words.get(pair.baseId);
    const derived = words.get(pair.derivedId);
    const derivedSenses = senses.get(pair.derivedId) ?? [];
    if (!base || !derived) return false;
    if (
      pair.category === DERIVATION_CATEGORY.CAUSATIVE_DOUBLET &&
      potentials.has(`${Math.min(pair.baseId, pair.derivedId)}:${Math.max(pair.baseId, pair.derivedId)}`)
    ) {
      return false;
    }
    if (pair.category === DERIVATION_CATEGORY.POTENTIAL && isTransitivityPair(base, derived, derivedSenses)) {
      return false;
    }
    return meaningsAgree(senses.get(pair.baseId) ?? [], derivedSenses, pair.category);
  });
}

/**
 * Replace `dict.word_derivation` in one transaction, then mark every reader's covered words as stale so each profile
 * is recomputed with the new links on its next read. Run after a JMdict import; `npm run dictionary:derivations` by
 * hand.
 */
export async function buildWordDerivations(
  dataSource: DataSource,
  options: { dryRun?: boolean } = {},
): Promise<{ pairs: number; byCategory: Record<number, number> }> {
  const started = Date.now();
  const pairs = await computeDerivations(dataSource);
  const byCategory: Record<number, number> = {};
  for (const pair of pairs) byCategory[pair.category] = (byCategory[pair.category] ?? 0) + 1;

  await inTransaction(dataSource, options.dryRun === true, async (runner) => {
    await runner.query(`DELETE FROM dict.word_derivation`);
    await insertChunks(
      runner,
      `INSERT INTO dict.word_derivation (base_id, derived_id, category)
       SELECT base_id, derived_id, category FROM jsonb_to_recordset($1::jsonb)
         AS r(base_id integer, derived_id integer, category smallint)
       ON CONFLICT DO NOTHING`,
      pairs.map((pair) => ({ base_id: pair.baseId, derived_id: pair.derivedId, category: pair.category })),
      WRITE_BATCH,
    );
    await runner.query(`UPDATE "UserVocabulary" SET covered_ids = NULL`);
  });
  if (!options.dryRun) invalidateDerivationIndex();

  logger.info(
    { pairs: pairs.length, byCategory, dryRun: options.dryRun === true, ms: Date.now() - started },
    'Built word derivations',
  );
  return { pairs: pairs.length, byCategory };
}

export interface DerivationLink {
  derivedId: number;
  category: number;
}

/** Base word id → the words derived from it, as `UserVocabulary` merges read it. */
export type DerivationIndex = ReadonlyMap<number, readonly DerivationLink[]>;

const INDEX_TTL_MS = 60 * 60 * 1000;
let cachedIndex: { value: Promise<DerivationIndex>; loadedAt: number } | null = null;

export function invalidateDerivationIndex(): void {
  cachedIndex = null;
}

/** The derivation links, read once per process and hour. Empty when the table is missing or not built yet. */
export function loadDerivationIndex(dataSource: DataSource): Promise<DerivationIndex> {
  if (cachedIndex && Date.now() - cachedIndex.loadedAt < INDEX_TTL_MS) return cachedIndex.value;
  const value = (async (): Promise<DerivationIndex> => {
    try {
      const rows: Array<{ base_id: number; derived_id: number; category: number }> = await dataSource.query(
        `SELECT base_id, derived_id, category FROM dict.word_derivation`,
      );
      const index = new Map<number, DerivationLink[]>();
      for (const row of rows) {
        let list = index.get(row.base_id);
        if (!list) {
          list = [];
          index.set(row.base_id, list);
        }
        list.push({ derivedId: row.derived_id, category: row.category });
      }
      return index;
    } catch (error) {
      logger.warn({ err: error }, 'Word derivations unavailable; i+N counts derived words as their own');
      cachedIndex = null;
      return new Map();
    }
  })();
  cachedIndex = { value, loadedAt: Date.now() };
  return value;
}
