import { toHiragana, toKatakana } from './kana';

/**
 * Hiragana and katakana as something to study: the units a card asks for, in the order a course teaches them, and what
 * a reader may type for each one. The server and the page share it, so a card's answer is the same offline.
 */

export type KanaScript = 'hiragana' | 'katakana';
/** Basic sounds, the ones with dakuten and handakuten, the combined ones (きゃ) and katakana's extended ones (ファ). */
type KanaBlock = 'basic' | 'voiced' | 'combined' | 'extended';

export interface KanaRow {
  /** Its first sound in romaji, which names it: `ka` for か行. */
  id: string;
  units: string[];
}

/** Romaji for each hiragana unit; the first one is the one shown. Katakana use the same, through their hiragana. */
const ROMAJI: Record<string, string[]> = {
  あ: ['a'],
  い: ['i'],
  う: ['u'],
  え: ['e'],
  お: ['o'],
  か: ['ka'],
  き: ['ki'],
  く: ['ku'],
  け: ['ke'],
  こ: ['ko'],
  さ: ['sa'],
  し: ['shi', 'si'],
  す: ['su'],
  せ: ['se'],
  そ: ['so'],
  た: ['ta'],
  ち: ['chi', 'ti'],
  つ: ['tsu', 'tu'],
  て: ['te'],
  と: ['to'],
  な: ['na'],
  に: ['ni'],
  ぬ: ['nu'],
  ね: ['ne'],
  の: ['no'],
  は: ['ha'],
  ひ: ['hi'],
  ふ: ['fu', 'hu'],
  へ: ['he'],
  ほ: ['ho'],
  ま: ['ma'],
  み: ['mi'],
  む: ['mu'],
  め: ['me'],
  も: ['mo'],
  や: ['ya'],
  ゆ: ['yu'],
  よ: ['yo'],
  ら: ['ra'],
  り: ['ri'],
  る: ['ru'],
  れ: ['re'],
  ろ: ['ro'],
  わ: ['wa'],
  を: ['wo', 'o'],
  ん: ['n', 'nn'],
  が: ['ga'],
  ぎ: ['gi'],
  ぐ: ['gu'],
  げ: ['ge'],
  ご: ['go'],
  ざ: ['za'],
  じ: ['ji', 'zi'],
  ず: ['zu'],
  ぜ: ['ze'],
  ぞ: ['zo'],
  だ: ['da'],
  ぢ: ['ji', 'di'],
  づ: ['zu', 'du'],
  で: ['de'],
  ど: ['do'],
  ば: ['ba'],
  び: ['bi'],
  ぶ: ['bu'],
  べ: ['be'],
  ぼ: ['bo'],
  ぱ: ['pa'],
  ぴ: ['pi'],
  ぷ: ['pu'],
  ぺ: ['pe'],
  ぽ: ['po'],
  ゔ: ['vu'],
};

/** Combined sounds: the consonant of the first kana with ゃ, ゅ or ょ. */
const COMBINED_STARTS: Array<[string, string[]]> = [
  ['き', ['ky']],
  ['し', ['sh', 'sy']],
  ['ち', ['ch', 'ty', 'cy']],
  ['に', ['ny']],
  ['ひ', ['hy']],
  ['み', ['my']],
  ['り', ['ry']],
  ['ぎ', ['gy']],
  ['じ', ['j', 'zy', 'jy']],
  ['び', ['by']],
  ['ぴ', ['py']],
];
const SMALL_Y: Array<[string, string]> = [
  ['ゃ', 'a'],
  ['ゅ', 'u'],
  ['ょ', 'o'],
];
for (const [first, starts] of COMBINED_STARTS) {
  for (const [small, vowel] of SMALL_Y) ROMAJI[first + small] = starts.map((start) => start + vowel);
}

/** Katakana-only sounds of words taken from other languages. */
const EXTENDED: Record<string, string[]> = {
  ファ: ['fa'],
  フィ: ['fi'],
  フェ: ['fe'],
  フォ: ['fo'],
  ティ: ['ti', 'thi'],
  ディ: ['di', 'dhi'],
  トゥ: ['tu', 'twu'],
  ドゥ: ['du', 'dwu'],
  ウィ: ['wi'],
  ウェ: ['we'],
  ウォ: ['wo'],
  シェ: ['she'],
  ジェ: ['je'],
  チェ: ['che'],
  ツァ: ['tsa'],
  ヴァ: ['va'],
  ヴィ: ['vi'],
  ヴ: ['vu'],
  ヴェ: ['ve'],
  ヴォ: ['vo'],
};

const BASIC_ROWS = [
  'あいうえお',
  'かきくけこ',
  'さしすせそ',
  'たちつてと',
  'なにぬねの',
  'はひふへほ',
  'まみむめも',
  'やゆよ',
  'らりるれろ',
  'わをん',
];
const VOICED_ROWS = ['がぎぐげご', 'ざじずぜぞ', 'だぢづでど', 'ばびぶべぼ', 'ぱぴぷぺぽ'];

/** Marks that are never a card of their own, only part of words: small っ doubles the next sound, ー draws out the
 * last one. A course allows them in its words from where it has them on. */
export const KANA_MARKS = new Set(['っ', 'ッ', 'ー']);

const SMALL = 'ゃゅょぁぃぅぇぉャュョァィゥェォ';

const rowId = (units: readonly string[]): string => {
  const first = units[0] ?? '';
  return romajiOf(first)[0] ?? first;
};

function rowsOf(script: KanaScript, block: KanaBlock): KanaRow[] {
  const inScript = (row: string[]) => (script === 'katakana' ? row.map(toKatakana) : row);
  const rows: string[][] = (() => {
    if (block === 'basic') return BASIC_ROWS.map((row) => Array.from(row));
    if (block === 'voiced') return VOICED_ROWS.map((row) => Array.from(row));
    if (block === 'combined') return COMBINED_STARTS.map(([first]) => SMALL_Y.map(([small]) => first + small));
    return [];
  })().map(inScript);
  if (block === 'extended') {
    if (script === 'hiragana') return [];
    const units = Object.keys(EXTENDED);
    rows.push(units.slice(0, 4), units.slice(4, 8), units.slice(8, 15), units.slice(15));
  }
  return rows.map((units) => ({ id: rowId(units), units }));
}

/** The blocks each script has, in the order a course teaches them. */
const BLOCKS: Record<KanaScript, KanaBlock[]> = {
  hiragana: ['basic', 'voiced', 'combined'],
  katakana: ['basic', 'voiced', 'combined', 'extended'],
};

/** The marks that come with a block: ー with katakana's first one, as most loanwords need it, small っ with the combined
 * sounds. */
function marksOf(script: KanaScript, block: KanaBlock): string {
  if (script === 'katakana' && block === 'basic') return 'ー';
  if (block === 'combined') return script === 'katakana' ? 'ッ' : 'っ';
  return '';
}

/** All the rows of a script, in the order a course teaches them. */
export const kanaRows = (script: KanaScript): KanaRow[] => BLOCKS[script].flatMap((block) => rowsOf(script, block));

/** A whole script as a source keeps it in its `characters`: its units in order, each mark before the first row whose
 * words can have it. */
export const kanaCourse = (script: KanaScript): string =>
  BLOCKS[script]
    .map(
      (block) =>
        marksOf(script, block) +
        rowsOf(script, block)
          .flatMap((row) => row.units)
          .join(''),
    )
    .join('');

/** Every unit that a card can ask for, hiragana and katakana. */
export const KANA_UNITS: ReadonlySet<string> = new Set(
  (['hiragana', 'katakana'] as const).flatMap((script) => kanaRows(script).flatMap((row) => row.units)),
);

/** Splits kana into units: a kana with the small one that follows it (きゃ, ファ) is one, a mark is one. */
export function kanaUnits(text: string): string[] {
  const chars = Array.from(text);
  const units: string[] = [];
  for (let i = 0; i < chars.length; i++) {
    const char = chars[i] ?? '';
    const next = chars[i + 1];
    if (next && SMALL.includes(next) && KANA_UNITS.has(char + next)) {
      units.push(char + next);
      i++;
    } else units.push(char);
  }
  return units;
}

/** What a reader may type for a unit, the usual one first. Nothing for a mark or something that is not kana. */
export function romajiOf(unit: string): string[] {
  return EXTENDED[unit] ?? ROMAJI[toHiragana(unit)] ?? [];
}

/** Whether what they typed reads that unit: any usual romaji, whatever its case and spaces. */
export function readsAs(unit: string, typed: string): boolean {
  const answer = typed.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  return answer.length > 0 && (romajiOf(unit).includes(answer) || answer === unit);
}

export const scriptOf = (unit: string): KanaScript => (/[ァ-ヺー]/u.test(unit) ? 'katakana' : 'hiragana');

/** Kana that beginners mix up, each group in one script. */
const LOOKALIKES = [
  'シツ',
  'ソン',
  'シン',
  'ツソ',
  'クケタ',
  'ユコ',
  'ウワ',
  'チテ',
  'フヌ',
  'マム',
  'ノメ',
  'ヲヨ',
  'ぬめ',
  'われね',
  'るろ',
  'さち',
  'きさ',
  'はほ',
  'あお',
  'いり',
  'こに',
];
export function kanaLookalikes(unit: string): string[] {
  const found = new Set<string>();
  for (const group of LOOKALIKES) {
    if (!group.includes(unit)) continue;
    for (const other of group) if (other !== unit) found.add(other);
  }
  return [...found];
}

/**
 * Cards keep integer targets. A kana of one letter uses the kanji's (`-2 × code point − skill`); a pair (きゃ) cannot,
 * so pairs take a range far below every code point: both letters are in U+3000..U+30FF, which leaves 256 × 256 pairs.
 * The parity is the skill in both, as `targetSkill` reads it.
 */
export const KANA_PAIR_BASE = 3_000_000;
const KANA_PAGE = 0x3000;

export function kanaPairTarget(unit: string, skill: 'writing' | 'recognition'): number | null {
  const [a, b, rest] = Array.from(unit);
  const first = a?.codePointAt(0);
  const second = b?.codePointAt(0);
  if (first === undefined || second === undefined || rest !== undefined) return null;
  if (first < KANA_PAGE || first > KANA_PAGE + 0xff || second < KANA_PAGE || second > KANA_PAGE + 0xff) return null;
  return -(KANA_PAIR_BASE + ((first - KANA_PAGE) * 256 + (second - KANA_PAGE)) * 2) - (skill === 'recognition' ? 1 : 0);
}

export function kanaPairOf(id: number): string | null {
  if (id > -KANA_PAIR_BASE) return null;
  const index = Math.floor((-id - KANA_PAIR_BASE) / 2);
  if (index >= 256 * 256) return null;
  return String.fromCodePoint(KANA_PAGE + Math.floor(index / 256), KANA_PAGE + (index % 256));
}

/** Whether a target asks for kana rather than a kanji. */
export const isKanaUnit = (unit: string): boolean => KANA_UNITS.has(unit);
