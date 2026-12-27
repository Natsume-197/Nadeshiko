import { STUDY_TEXT_LIMITS } from '@brigadasos/nadeshiko-shared/study';

/** Turns what a subtitle, a book or a pasted text says into sentences. */

const KANJI = '\\p{Script=Han}々〆ヶ';
const KANA = '\\p{Script=Hiragana}\\p{Script=Katakana}ー';
const JAPANESE = new RegExp(`[${KANJI}${KANA}]`, 'u');
/** The reading of a word after it, in brackets: 食(た)べる, 薔薇（ばら）. */
const READING = new RegExp(`(?<=[${KANJI}])[(（][${KANA}]+[)）]`, 'gu');
/** The marks of Aozora Bunko: 薔薇《ばら》, where the word begins, and notes about the page. */
const AOZORA = /《[^》]*》|｜|［＃[^］]*］/g;
/** Who speaks, sounds and songs, written for those who cannot hear. */
const NOT_SAID = /[(（][^()（）]*[)）]|[[［【][^[\]［］【】]*[\]］】]|[♪♫♬～〜]+(?=\s|$)|^[♪♫♬～〜\s]+/g;
/** A sentence ends here, with the brackets it closes. */
const SENTENCE = /[^。．！？!?]*(?:[。．！？!?]+[」』）)】”"’]*|$)/g;
/** Where a sentence without an end can be cut. */
const PAUSE = /[^、，,\s]*(?:[、，,\s]+|$)/g;

const hasJapanese = (text: string) => JAPANESE.test(text);
const tidy = (text: string) =>
  text
    .normalize('NFC')
    .replace(/[\s\u200b\ufeff]+/g, ' ')
    .trim();

/** Pieces of a text that keep to a length, cut where one of them ends. */
function within(text: string, longest: number): string[] {
  if (text.length <= longest) return [text];
  const out: string[] = [];
  let piece = '';
  for (const part of text.match(PAUSE) ?? []) {
    if (piece && piece.length + part.length > longest) {
      out.push(piece);
      piece = '';
    }
    piece += part;
    for (; piece.length > longest; piece = piece.slice(longest)) out.push(piece.slice(0, longest));
  }
  return piece ? [...out, piece] : out;
}

const kept = (sentences: string[]): string[] =>
  sentences
    .map(tidy)
    .filter(hasJapanese)
    .flatMap((sentence) => within(sentence, STUDY_TEXT_LIMITS.sentence));

/** The sentences of a text with a paragraph on each line. */
export function sentencesOf(text: string): string[] {
  const clean = text.replace(AOZORA, '').replace(READING, '');
  return kept(clean.split(/[\r\n\u2028\u2029]+/).flatMap((line) => line.match(SENTENCE) ?? []));
}

/** What a subtitle says each time. Some say the same twice in a row, for its shadow or its colour. */
function linesOf(cues: string[]): string[] {
  const lines = kept(
    cues.map((cue) =>
      cue
        .split('\n')
        .map((line) =>
          line
            .replace(/^\s*[-‐－–—]\s*/, '')
            .replace(READING, '')
            .replace(NOT_SAID, ''),
        )
        .join(' '),
    ),
  );
  return lines.filter((line, i) => line !== lines[i - 1]);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', nbsp: ' ', quot: '"' };
const untagged = (text: string) =>
  text
    .replace(/<rt>.*?<\/rt>/gs, '')
    .replace(/<[^>]*>|\{\\[^}]*\}/g, '')
    .replace(/&(amp|lt|gt|nbsp|quot);/g, (_, name: string) => ENTITIES[name] ?? '');

/** SubRip and WebVTT: a line with two times, and what is said until an empty line. */
function timedCues(text: string): string[] {
  const cues: string[][] = [];
  let cue: string[] | null = null;
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (line.includes('-->')) {
      // Without an empty line before, the number of this one looks like something the last one said.
      if (cue && /^\d+$/.test(cue.at(-1) ?? '')) cue.pop();
      cue = [];
      cues.push(cue);
    } else if (line.trim() === '') cue = null;
    else cue?.push(line.trim());
  }
  return cues.map((lines) => untagged(lines.join('\n')));
}

/** Advanced SubStation Alpha: the text is the last field, and its commas are its own. */
function eventCues(text: string): string[] {
  const events = text.slice(text.search(/^\[Events\]/im));
  const fields = (/^Format:(.*)$/im.exec(events)?.[1] ?? '').split(',').length;
  return [...events.matchAll(/^Dialogue:(.*)$/gim)].flatMap(([, line = '']) => {
    const said = line
      .split(',')
      .slice(Math.max(fields, 10) - 1)
      .join(',');
    // Drawings are written as text too.
    if (/\{[^}]*\\p[1-9]/.test(said)) return [];
    return [untagged(said.replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' '))];
  });
}

/** The sentences of a file that is only text, whatever its name says. */
export function sentencesOfFile(text: string): string[] {
  if (/^\[Events\]/im.test(text) && /^Dialogue:/im.test(text)) return linesOf(eventCues(text));
  if (/^\s*[\d:.,]+\s*-->\s*[\d:.,]+/m.test(text)) return linesOf(timedCues(text));
  return sentencesOf(text);
}
