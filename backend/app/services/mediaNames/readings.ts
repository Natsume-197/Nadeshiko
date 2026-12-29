/** The readings a spelling may have that sound like a name written in a translation or a catalogue. */

import { hasHanScript, toHiragana } from '@app/services/parser/combine/kana';
import type { NameDictionary } from './dictionary';
import { nameKey, readingKey, romanize, wordKey } from './spelling';

const LONGEST_READING = 10;
/** How many times likelier the best composed reading must be than the next: どう over ど for 堂. */
const CLEARLY_LIKELIER = 10;
/** A kanji read some way in fewer words than this takes more than a likeness to believe: 善 is ぜんじ in one name. */
const RARE_READING = 0.01;

/** Whether joining them runs two vowels into one: の + おん, し + いち, こ + うち. */
function sharesVowel(start: string, reading: string): boolean {
  const last = romanize(start).slice(-1);
  const first = romanize(reading).charAt(0);
  return /[aiueo]/.test(first) && (last === first || (last === 'o' && first === 'u'));
}

interface Composed {
  /** The product of how usual each kanji's reading is. */
  weight: number;
  /** Two kanji share a vowel (の + おん in 乃音子), so the name may just as well be read のん. */
  merged: boolean;
  rare: boolean;
}

/**
 * Readings for a name no dictionary has, put together from how each of its kanji is read elsewhere: 照 てる + 橋 はし is
 * Teruhashi. The likeliest first; `sure` when each kanji is often read so and no other reading (they differ only in a long
 * vowel) is nearly as likely.
 */
export function composedReadings(
  surface: string,
  key: string,
  kanji: NameDictionary['kanji'],
): { readings: string[]; sure: boolean } {
  let found = new Map<string, Composed>([['', { weight: 1, merged: false, rare: false }]]);
  for (const char of surface) {
    const uses = kanji.get(char);
    if (!uses) return { readings: [], sure: false };
    const longer = new Map<string, Composed>();
    for (const [start, { weight, merged, rare }] of found) {
      const before = readingKey(start);
      for (const [reading, share] of uses) {
        const whole = start + reading;
        const soFar = readingKey(whole);
        // A kanji that adds no sound is not read so: 一 is not う in 和道一, Wado.
        if (whole.length > LONGEST_READING || soFar === before) continue;
        // The last letter may still change with the next kanji (しょ + う is `sho`), so it is left out.
        if (!key.startsWith(soFar.slice(0, Math.max(1, soFar.length - 1)))) continue;
        const next = {
          weight: weight * share,
          merged: merged || sharesVowel(start, reading),
          rare: rare || share < RARE_READING,
        };
        if (next.weight > (longer.get(whole)?.weight ?? 0)) longer.set(whole, next);
      }
    }
    found = longer;
  }
  const fits = [...found]
    .filter(([reading]) => reading !== '' && !reading.endsWith('っ') && readingKey(reading) === key)
    .sort(([a, one], [b, other]) => other.weight - one.weight || a.length - b.length);
  const [best, next] = fits;
  return {
    readings: fits.map(([reading]) => reading),
    sure:
      best !== undefined &&
      !best[1].merged &&
      !best[1].rare &&
      (next === undefined || best[1].weight >= next[1].weight * CLEARLY_LIKELIER),
  };
}

/** One character as AniList names it. */
export interface CatalogueCharacter {
  native: string | null;
  first: string | null;
  last: string | null;
}

/** How a spelling is read if it is the name a catalogue romanizes so; undefined when it cannot be that name. */
function readingOf(surface: string, romaji: string, dictionary: NameDictionary): string | undefined {
  const key = nameKey(romaji);
  if (!key) return undefined;
  if (!hasHanScript(surface)) return readingKey(surface) === key ? toHiragana(surface) : undefined;
  const exact = romaji.toLowerCase().replace(/[^a-z]/g, '');
  const readings = dictionary.names.get(surface) ?? [];
  const alike = readings.filter((reading) => readingKey(reading) === key);
  if (alike.length > 0) return alike.find((reading) => romanize(reading) === exact) ?? alike[0];
  // 月 is Light: a reading that sounds like an English word, written as that word.
  const word = readings.find((reading) =>
    dictionary.loanwords.get(reading)?.some((term) => wordKey(term) === wordKey(romaji)),
  );
  if (word) return word;
  const composed = composedReadings(surface, key, dictionary.kanji);
  return (
    composed.readings.find((reading) => romanize(reading) === exact) ??
    (composed.sure ? composed.readings[0] : undefined)
  );
}

const nameParts = (native: string | null) => (native ?? '').split(/[\s　]+/).filter(Boolean);

/** Every way to cut a character's name into family and given name. A space in it leaves one. */
function cuts(native: string | null): Array<[string, string]> {
  const parts = nameParts(native);
  if (parts.length === 2) return [parts as [string, string]];
  const whole = parts.join('');
  return Array.from({ length: Math.max(0, whole.length - 1) }, (_, i) => [whole.slice(0, i + 1), whole.slice(i + 1)]);
}

/** The spellings `catalogueNames` may ask the dictionary about. */
export function catalogueSpellings(characters: readonly CatalogueCharacter[]): string[] {
  return characters.flatMap(({ native }) => [nameParts(native).join(''), ...cuts(native).flat()]).filter(hasHanScript);
}

/** The names of a title's characters, each with its reading: 夜神 やがみ and 月 らいと from "夜神月, Light Yagami". */
export function catalogueNames(
  characters: readonly CatalogueCharacter[],
  dictionary: NameDictionary,
): Map<string, Set<string>> {
  const names = new Map<string, Set<string>>();
  const add = (surface: string, reading: string) => {
    if (hasHanScript(surface)) names.set(surface, (names.get(surface) ?? new Set()).add(reading));
  };
  for (const { native, first, last } of characters) {
    const whole = nameParts(native).join('');
    if (!hasHanScript(whole)) continue;
    if (first && last) {
      const read = cuts(native).flatMap(([family, given]) => {
        const readings = [readingOf(family, last, dictionary), readingOf(given, first, dictionary)] as const;
        if (!readings[0] || !readings[1]) return [];
        const known = [family, given].every((part) => !hasHanScript(part) || dictionary.names.has(part));
        return [{ family, given, readings: [readings[0], readings[1]] as const, known }];
      });
      // Two ways to cut a name put together from its kanji (one of them wrong) say nothing.
      const cut = read.find(({ known }) => known) ?? (read.length === 1 ? read[0] : undefined);
      if (!cut) continue;
      add(cut.family, cut.readings[0]);
      add(cut.given, cut.readings[1]);
      continue;
    }
    const name = (first || last || '').trim();
    // More than one word for one name is a description: 記憶細胞, Kioku Saibou.
    const reading = /\s/.test(name) ? undefined : readingOf(whole, name, dictionary);
    if (reading) add(whole, reading);
  }
  return names;
}
