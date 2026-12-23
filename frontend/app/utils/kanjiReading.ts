import { toHiragana } from '#shared/utils/wordEntry';

/** The voiced forms a reading's first kana takes inside a compound (かみ → がみ in 手紙). */
const VOICED: Record<string, string> = {
  か: 'が',
  き: 'ぎ',
  く: 'ぐ',
  け: 'げ',
  こ: 'ご',
  さ: 'ざ',
  し: 'じ',
  す: 'ず',
  せ: 'ぜ',
  そ: 'ぞ',
  た: 'だ',
  ち: 'ぢじ',
  つ: 'づず',
  て: 'で',
  と: 'ど',
  は: 'ばぱ',
  ひ: 'びぴ',
  ふ: 'ぶぷ',
  へ: 'べぺ',
  ほ: 'ぼぽ',
};

/** As written, voiced, and shortened before a doubled consonant (がく → がっ in 学校). */
function writtenForms(stem: string): Set<string> {
  const forms = [stem, ...[...(VOICED[stem[0] ?? ''] ?? '')].map((voiced) => voiced + stem.slice(1))];
  const shortened = forms.filter((form) => /.[つちくき]$/.test(form)).map((form) => `${form.slice(0, -1)}っ`);
  return new Set([...forms, ...shortened]);
}

interface Split {
  readings: string[];
  score: number;
}

/**
 * The readings that spell `ruby` across these kanji in order (彼女, かのじょ: かの + ジョ). Among several ways, the one
 * with most readings as written and most okurigana agreeing with the kana that follow, then the dictionary's order.
 */
function splitRuby(ruby: string, characters: string[], after: string, readingsOf: ReadingsOf): Split | null {
  const [character, ...rest] = characters;
  if (character === undefined) return ruby === '' ? { readings: [], score: 0 } : null;

  let best: Split | null = null;
  for (const reading of readingsOf(character)) {
    const [stem = '', okurigana = ''] = toHiragana(reading.replace(/-/g, '')).split('.');
    if (!stem) continue;
    let agreeing = 0;
    if (rest.length === 0) {
      while (agreeing < okurigana.length && okurigana[agreeing] === after[agreeing]) agreeing += 1;
      // Okurigana the word does not have means another reading.
      if (okurigana && after && agreeing === 0) continue;
    }
    for (const form of writtenForms(stem)) {
      if (!ruby.startsWith(form)) continue;
      const next = splitRuby(ruby.slice(form.length), rest, after, readingsOf);
      if (!next) continue;
      const score = next.score + agreeing + (form === stem ? 1 : 0);
      if (!best || score > best.score) best = { readings: [reading, ...next.readings], score };
    }
  }
  return best;
}

type ReadingsOf = (character: string) => readonly string[];

/**
 * The dictionary reading each kanji has in one word, from the word's furigana, which groups neighbouring kanji under
 * one ruby. A kanji is left out when no combination of readings explains its ruby (今日 read きょう). The backend's
 * `readingInWord` (`kanji.ts`) sorts the kanji card's example words by the same written forms.
 */
export function kanjiReadingsInWord(
  furigana: ReadonlyArray<{ text: string; reading: string }>,
  readingsOf: ReadingsOf,
): Map<string, string> {
  const found = new Map<string, string>();
  furigana.forEach((segment, index) => {
    if (!segment.reading) return;
    const characters = [...segment.text];
    const following = furigana[index + 1];
    const after = following && !following.reading ? following.text : '';
    const split = splitRuby(toHiragana(segment.reading), characters, after, readingsOf);
    characters.forEach((character, at) => {
      const reading = split?.readings[at];
      if (reading && !found.has(character)) found.set(character, reading);
    });
  });
  return found;
}
