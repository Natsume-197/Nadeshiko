/**
 * Finds a title's names and how they are read, from its own translations. The Japanese does not say how 月 is read, but
 * a subtitle writes it: if most sentences with 月 have `Light` in both translations, and hardly any other sentence
 * does, 月 is らいと in this title. The characters of its catalogue entry confirm a name, or bring one by themselves.
 *
 * Pure: the caller brings the sentences and the dictionaries. What is not clear goes to `review`, and is not applied.
 */

import type { SlimToken } from '@app/models/Segment';
import { hasKanji, toHiragana } from '@app/services/parser/combine/kana';
import { canBeName, kanjiRuns, saysMeaning } from './apply';
import type { NameDictionary } from './dictionary';
import { catalogueNames, catalogueSpellings, composedReadings, type CatalogueCharacter } from './readings';
import { isWordKey, nameKey, namesInBoth, readingKey, wordKey } from './spelling';

/** Bump when the rules change what they find, so every title is looked at again. */
export const NAME_RULES_VERSION = 1;

export interface TitleSentence {
  english: string;
  spanish: string;
  /** As the parser left them (`undoNames`). */
  tokens: readonly SlimToken[];
}

export type NameSource = 'translation' | 'catalogue' | 'both';

export type ReviewReason =
  /** The catalogue reads it another way. */
  | 'disagreement'
  /** It nearly always goes next to the same kanji: a piece of a longer name. */
  | 'piece'
  /** Its translations are machine-made, so both may repeat one mistake. */
  | 'machine-translated'
  /** Several readings are written the same (ようこ and よこ are both Yoko), or the only one is unusual. */
  | 'uncertain-reading'
  /** The translations often mean the ordinary word. */
  | 'ordinary-word'
  /** Only the catalogue has it, and it is also an ordinary word. */
  | 'catalogue-only'
  | 'little-evidence';

export interface FoundName {
  surface: string;
  reading: string;
  key: string;
  source: NameSource;
  /** Null when it is clear enough to apply. */
  review: ReviewReason | null;
  /** Its meanings as an ordinary word, in the English of a sentence that uses it so. */
  meanings: string[];
  /** Other readings its translations use for it, each only in the sentences that write it so (`TitleName.also`). */
  also: string[];
  /** Sentences that have it, and how many of those have the name in both translations. */
  sentences: number;
  supported: number;
  /** How many times the parser read it another way or cut it. */
  wrong: number;
}

export interface TitleInput {
  sentences: readonly TitleSentence[];
  characters: readonly CatalogueCharacter[];
  /** Whether people translated it: subtitles of anime and drama, not an audiobook's. */
  translatedByPeople: boolean;
}

/** A name shared by the translations of at least this part of its sentences, and this many times likelier there than in
 * the rest of the title. */
const MIN_SHARE = 0.2;
const MIN_LIFT = 8;
/** Of the sentences whose translations have the name, how many must have the spelling. */
const MIN_PRECISION = 0.3;
/** To apply it with no catalogue behind it, or to join what the parser cut. */
const CLEAR_SHARE = 0.4;
const CLEAR_SUPPORT = 3;
const LONGEST_JOINED = 4;
/** After a name, not part of it: 雪乃様, 大門弟. */
const TITLES = /[様殿君氏家兄弟姉妹父母女]$/u;
const AFTER_NAME = new Set('君様殿氏先兄姉軍賞');

interface Occurrences {
  /** Indexes of its sentences. */
  sentences: number[];
  /** Times it is one token, by reading (hiragana). */
  read: Map<string, number>;
  /** Times it is cut into several tokens. */
  cut: number;
  /** The one-kanji words right after (+) or before (-) it. */
  beside: Map<string, number>;
  /** What it makes with the kanji word before or after it, when it is one token. */
  within: Map<string, number>;
}

/** What is left of a spelling when it is cut once: 橋本 and 環奈, 橋 and 本環奈… */
const pieces = (surface: string): string[] =>
  Array.from({ length: surface.length - 1 }, (_, i) => [surface.slice(0, i + 1), surface.slice(i + 1)]).flat();

const count = <K>(counts: Map<K, number>, key: K, by = 1) => counts.set(key, (counts.get(key) ?? 0) + by);
const sum = (counts: Map<unknown, number>) => [...counts.values()].reduce((total, n) => total + n, 0);

export interface TitleSpellings {
  occurrences: Map<string, Occurrences>;
  /** The names in both translations of each sentence, and in how many sentences each one is. */
  keys: ReadonlyArray<ReadonlySet<string>>;
  keyCounts: ReadonlyMap<string, number>;
}

/** Every spelling of a title that could be a name, with where it is. */
export function readTitle(sentences: readonly TitleSentence[]): TitleSpellings {
  const occurrences = new Map<string, Occurrences>();
  const at = (surface: string): Occurrences => {
    let entry = occurrences.get(surface);
    if (!entry) {
      entry = { sentences: [], read: new Map(), cut: 0, beside: new Map(), within: new Map() };
      occurrences.set(surface, entry);
    }
    return entry;
  };
  const keyCounts = new Map<string, number>();
  const keys = sentences.map(({ english, spanish, tokens }, index) => {
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i] as SlimToken;
      for (const { surface, length } of kanjiRuns(tokens, i)) {
        if (length === 1 && !canBeName(token, tokens[i - 1])) continue;
        if (length > 1 && surface.length > LONGEST_JOINED) break;
        const entry = at(surface);
        if (entry.sentences.at(-1) !== index) entry.sentences.push(index);
        if (length === 1) count(entry.read, toHiragana(token.r));
        else entry.cut += 1;
        for (const [side, other] of [
          ['-', tokens[i - 1]],
          ['+', tokens[i + length]],
        ] as const) {
          const touches = side === '-' ? other?.e === token.b : other?.b === tokens[i + length - 1]?.e;
          if (!other || !touches || !hasKanji(other.s)) continue;
          if (length === 1) count(entry.within, side === '-' ? other.s + surface : surface + other.s);
          if (other.s.length === 1) count(entry.beside, side + other.s);
        }
      }
    }
    const names = namesInBoth(english, spanish);
    for (const key of names) count(keyCounts, key);
    return names;
  });
  return { occurrences, keys, keyCounts };
}

/** What `findNames` needs from the dictionaries for this title. */
export function lookupsFor(
  title: TitleSpellings,
  characters: readonly CatalogueCharacter[],
): { spellings: string[]; englishWords: string[] } {
  const spellings = new Set(catalogueSpellings(characters));
  for (const [surface, { sentences }] of title.occurrences) {
    if (sentences.length < 2) continue;
    spellings.add(surface);
    // Its pieces tell a longer name from two (`isPartOf`).
    for (const piece of pieces(surface)) spellings.add(piece);
  }
  const englishWords = new Set<string>();
  for (const [key, n] of title.keyCounts) if (n >= 2 && isWordKey(key)) englishWords.add(key.slice(1));
  for (const { first, last } of characters)
    for (const name of [first, last]) if (name) englishWords.add(name.toLowerCase());
  return { spellings: [...spellings], englishWords: [...englishWords] };
}

interface Evidence {
  reading: string;
  key: string;
  /** Other readings the same key fits as well. */
  alike: Set<string>;
  uncertain: boolean;
  supported: number;
  share: number;
}

export function findNames(input: TitleInput, title: TitleSpellings, dictionary: NameDictionary): FoundName[] {
  const { occurrences, keys, keyCounts } = title;
  const total = keys.length;
  const catalogue = catalogueNames(input.characters, dictionary);

  /** How many of these sentences have the name in both translations; 0 when it is not theirs in particular. */
  const support = (sentences: readonly number[], key: string): number => {
    const everywhere = keyCounts.get(key) ?? 0;
    if (everywhere < 2) return 0;
    let supported = 0;
    for (const index of sentences) if (keys[index]?.has(key)) supported += 1;
    const share = supported / sentences.length;
    const elsewhere = (everywhere - supported) / Math.max(1, total - sentences.length);
    if (supported < 2 || share < MIN_SHARE || supported / everywhere < MIN_PRECISION) return 0;
    return share / Math.max(elsewhere, 1 / total) >= MIN_LIFT ? supported : 0;
  };

  /** The dictionary reading of the spelling that its translations write. */
  function evidenceFor(surface: string, entry: Occurrences): Evidence | undefined {
    const found: Array<{ reading: string; key: string; supported: number }> = [];
    for (const reading of dictionary.names.get(surface) ?? []) {
      const loanwords = dictionary.loanwords.get(reading) ?? [];
      for (const key of new Set([
        readingKey(reading),
        ...loanwords.filter((word) => !word.includes(' ') && word.length > 2).map(wordKey),
      ])) {
        if (key.length < 2) continue;
        const supported = support(entry.sentences, key);
        if (supported === 0) continue;
        // 湊 beside 崎 is Minatozaki: the reading belongs to the longer name.
        let longer = 0;
        for (const [whole, n] of entry.within) if (dictionary.names.get(whole)?.includes(reading)) longer += n;
        if (longer < supported * 0.5) found.push({ reading, key, supported });
      }
    }
    if (found.length === 0) return undefined;
    const supported = Math.max(...found.map((one) => one.supported));
    const best = found.filter((one) => one.supported === supported);
    const now = [...entry.read].sort((a, b) => b[1] - a[1])[0]?.[0];
    const words = dictionary.words.get(surface) ?? [];
    const listed = catalogue.get(surface);
    const rank = ({ reading }: { reading: string }) =>
      (listed?.has(reading) ? 0 : 8) + (reading === now ? 0 : 4) + (words.includes(reading) ? 0 : 2);
    best.sort((a, b) => rank(a) - rank(b) || a.reading.length - b.reading.length);
    const first = best[0] as (typeof best)[number];
    return {
      reading: first.reading,
      key: first.key,
      alike: new Set(best.map(({ reading }) => reading)),
      uncertain: best.length > 1,
      supported,
      share: supported / entry.sentences.length,
    };
  }

  /** A name in no dictionary, read as its kanji are read elsewhere if that is what the translations write. */
  function composedEvidence(surface: string, entry: Occurrences): Evidence | undefined {
    if (surface.length < 2 || dictionary.names.has(surface) || dictionary.words.has(surface)) return undefined;
    if (TITLES.test(surface) || !/^[\p{Script=Han}々]+$/u.test(surface)) return undefined;
    const shared = new Map<string, number>();
    for (const index of entry.sentences) {
      for (const key of keys[index] ?? []) if (!isWordKey(key) && key.length > 2) count(shared, key);
    }
    for (const [key] of [...shared].sort((a, b) => b[1] - a[1]).slice(0, 4)) {
      const supported = support(entry.sentences, key);
      const share = supported / entry.sentences.length;
      if (supported < CLEAR_SUPPORT || share < CLEAR_SHARE) continue;
      const { readings, sure } = composedReadings(surface, key, dictionary.kanji);
      const listed = readings.find((reading) => catalogue.get(surface)?.has(reading));
      const [likeliest] = readings;
      if (!likeliest || isPartOf(surface, key)) continue;
      return {
        reading: listed ?? likeliest,
        key,
        alike: new Set([listed ?? likeliest]),
        uncertain: !listed && !sure,
        supported,
        share,
      };
    }
    return undefined;
  }

  /** Whether the name is a piece of the spelling's own: Kanna is 環奈 in 橋本環奈. */
  const isPartOf = (surface: string, key: string): boolean =>
    pieces(surface).some(
      (piece) =>
        [...(dictionary.names.get(piece) ?? []), ...(occurrences.get(piece)?.read.keys() ?? [])].some(
          (reading) => readingKey(reading) === key,
        ) ||
        (piece.length > 1 && composedReadings(piece, key, dictionary.kanji).sure),
    );

  /** Two words side by side that a catalogue lists as somebody: 記憶細胞, a memory cell. A name's own pieces are not
   * both words. */
  const isPhrase = (surface: string): boolean =>
    surface.length >= LONGEST_JOINED &&
    [2, surface.length - 2].some((at) =>
      [surface.slice(0, at), surface.slice(at)].every(
        (piece) => dictionary.words.has(piece) || dictionary.names.has(piece),
      ),
    );

  function meaningsOf(surface: string, key: string): string[] {
    if (!dictionary.words.has(surface)) return [];
    return (dictionary.meanings.get(surface) ?? []).filter(
      (meaning) => meaning.length > 2 && nameKey(meaning) !== key && wordKey(meaning) !== key,
    );
  }

  /** The spelling's other readings that the translations write where it is, and hardly anywhere else: かず of 和. */
  function alsoRead(surface: string, entry: Occurrences, key: string): string[] {
    const also = new Map<string, string>();
    const known = [entry.read.keys(), dictionary.words.get(surface) ?? [], dictionary.names.get(surface) ?? []];
    for (const reading of known.flatMap((readings) => [...readings])) {
      const other = readingKey(reading);
      if (other === key || other.length < 3 || also.has(other)) continue;
      const together = entry.sentences.filter((index) => keys[index]?.has(other) && !keys[index]?.has(key)).length;
      if (together >= 2 && together / (keyCounts.get(other) ?? 1) >= MIN_PRECISION) also.set(other, reading);
    }
    return [...also.values()];
  }

  /** How many times the parser got it wrong: another reading, or cut. */
  const wrongIn = (entry: Occurrences, reading: string, alike: ReadonlySet<string>): number => {
    const key = readingKey(reading);
    let wrong = entry.cut;
    for (const [read, n] of entry.read) if (!alike.has(read) && readingKey(read) !== key) wrong += n;
    return wrong;
  };

  function reviewReason(surface: string, entry: Occurrences, evidence: Evidence, meanings: string[]) {
    const listed = catalogue.get(surface);
    if (listed) {
      const agrees = [...listed].some(
        (reading) => reading === evidence.reading || readingKey(reading) === readingKey(evidence.reading),
      );
      return agrees ? null : 'disagreement';
    }
    const [neighbour] = [...entry.beside].sort((a, b) => b[1] - a[1]);
    if (neighbour && !AFTER_NAME.has(neighbour[0].slice(1)) && neighbour[1] * 2 >= sum(entry.read) + entry.cut) {
      return 'piece';
    }
    if (!input.translatedByPeople) return 'machine-translated';
    if (evidence.uncertain) return 'uncertain-reading';
    if (evidence.supported < CLEAR_SUPPORT || evidence.share < CLEAR_SHARE || isWordKey(evidence.key)) {
      return 'little-evidence';
    }
    const ordinary = entry.sentences.filter((index) =>
      saysMeaning(input.sentences[index]?.english ?? '', meanings),
    ).length;
    return ordinary * 4 > evidence.supported ? 'ordinary-word' : null;
  }

  const names: FoundName[] = [];
  for (const [surface, entry] of occurrences) {
    const sentences = entry.sentences.length;
    const joined = entry.cut > 0 && entry.read.size === 0;
    const evidence =
      sentences >= (joined ? CLEAR_SUPPORT : 2)
        ? (evidenceFor(surface, entry) ?? composedEvidence(surface, entry))
        : undefined;
    const listed = catalogue.get(surface);
    if (evidence) {
      const meanings = meaningsOf(surface, evidence.key);
      const review = reviewReason(surface, entry, evidence, meanings);
      const wrong = wrongIn(entry, evidence.reading, evidence.alike);
      if (review && wrong === 0) continue;
      names.push({
        surface,
        reading: evidence.reading,
        key: evidence.key,
        source: listed && review !== 'disagreement' ? 'both' : 'translation',
        review,
        meanings,
        also: alsoRead(surface, entry, evidence.key),
        sentences,
        supported: evidence.supported,
        wrong,
      });
    } else if (listed) {
      const [reading] = [...listed] as [string];
      const ordinary = dictionary.words.has(surface) || (entry.cut > 0 && (isPhrase(surface) || TITLES.test(surface)));
      const wrong = wrongIn(entry, reading, listed);
      const review = listed.size > 1 ? 'uncertain-reading' : ordinary ? 'catalogue-only' : null;
      if (review && wrong === 0) continue;
      const key = readingKey(reading);
      names.push({
        surface,
        reading,
        key,
        source: 'catalogue',
        review,
        meanings: meaningsOf(surface, key),
        also: alsoRead(surface, entry, key),
        sentences,
        supported: 0,
        wrong,
      });
    }
  }
  return names.sort((a, b) => b.wrong - a.wrong || b.sentences - a.sentences || (a.surface < b.surface ? -1 : 1));
}
