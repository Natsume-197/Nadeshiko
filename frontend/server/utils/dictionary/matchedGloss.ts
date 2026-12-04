import type { Candidate } from '~~/server/utils/dictionary/types';

/** How many of the matched sense's other meanings a chip shows: enough to tell 喫する ("drink, smoke") from 食う. */
const CHIP_MEANINGS = 2;

/** Lower-case words, for matching whole words: `eat` is in "to eat; to drink", not in "great". */
const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^a-z0-9']+/)
    .filter(Boolean);

/** A meaning without its notes in parentheses, nested ones included, and without a leading `to` or article:
 * "dog (Canis (lupus) familiaris)" is "dog", "a swim" is "swim". */
function bare(text: string): string {
  let rest = text;
  for (let previous = ''; previous !== rest; ) {
    previous = rest;
    rest = rest.replace(/\([^()]*\)/g, ' ');
  }
  return wordsOf(rest.replace(/^\s*(?:to|the|an?)\s+/i, '')).join(' ');
}

/**
 * What sets a word apart from an English search, from the sense that matched: its other meanings, without the one
 * every chip shares (喫する for `eat`: "drink, smoke"; いただく: "drink", not its first sense, "to receive"). A
 * meaning that is the search with a note (犬: "dog (Canis (lupus) familiaris)") or an article ("a swim") counts as
 * the search, unless the note is all that sets the word apart (戌: "the Dog (eleventh sign of the Chinese zodiac)").
 * Empty when the sense says only the search (食う: "to eat"), null when no sense says it in so many words: the chip
 * then shows the word's first meaning.
 */
export function matchedGloss(candidate: Candidate, query: string): string | null {
  const searched = bare(query);
  const wanted = ` ${searched} `;
  const word = candidate as {
    entries?: Array<{ senses?: Array<{ definitions?: Array<{ lang?: string; text?: string }> }> }>;
  };
  const says = (text: string) => ` ${wordsOf(text).join(' ')} `.includes(wanted);
  for (const sense of (word.entries ?? []).flatMap((entry) => entry.senses ?? [])) {
    const english = (sense.definitions ?? []).flatMap((definition) =>
      definition.lang === 'en' && definition.text ? [definition.text] : [],
    );
    if (english.some(says)) {
      const others = english.filter((text) => bare(text) !== searched);
      // Nothing else to say: the search's own note is then what sets the word apart (戌: "the Dog (eleventh sign
      // of the Chinese zodiac)").
      const shown = others.length > 0 ? others : english.filter((text) => text.includes('('));
      return shown
        .slice(0, CHIP_MEANINGS)
        .map((text) => text.replace(/^to /, ''))
        .join(', ');
    }
  }
  return null;
}
