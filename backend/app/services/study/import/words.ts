import { parseStudyCardKey, studyCardKey } from '@brigadasos/nadeshiko-shared/study';
import type { ImportedCard } from '@brigadasos/nadeshiko-shared/studyImport';
import { toHiragana } from '@app/services/parser/combine/kana';
import {
  addCandidatesForKey,
  type AttributionWord,
  type WordAttributionLookup,
} from '@app/services/search/segmentDocument/wordAttribution';
import { cleanAnkiFieldValue, matchWord } from '@app/services/vocabulary/importers';
import { resolveReadings } from '../cards';
import type { Db } from '../db';
import { spokenWord } from '../spokenWords';

/** The word a card of the file is about, with the key of its card here, or why it is left out. One of our own backup that is
 * of no word has the number of its note. */
export type FoundWord = { wordId: number; key: string } | 'unknown' | 'ambiguous';

type Aliases = ReadonlyMap<string, number | null>;

/** Whether the dictionary writes the word like that, in either kana, or reads it so. */
function isWritten(word: AttributionWord, text = ''): boolean {
  const wanted = toHiragana(cleanAnkiFieldValue(text).cleaned);
  return word.formTexts.some((form) => toHiragana(form) === wanted);
}

function wordIdOf(
  { word, reading, wordId }: ImportedCard,
  lookup: WordAttributionLookup,
  aliases: Aliases,
): number | 'unknown' | 'ambiguous' {
  // What the reader said this text is goes first.
  if (aliases.has(word)) return aliases.get(word) ?? 'unknown';
  // A number alone proves nothing: another app may have given it to a word of its own.
  const numbered = wordId === undefined ? undefined : lookup.words.get(wordId);
  if (numbered && (isWritten(numbered, word) || isWritten(numbered, reading))) return numbered.id;
  const match = matchWord(word, reading, lookup);
  if ('wordId' in match) return match.wordId;
  if ('candidates' in match) return 'ambiguous';
  // For the vocabulary, a word in wide letters like ＣＤ is no Japanese.
  const written = new Set<number>();
  if (match.reason === 'non_word') addCandidatesForKey(lookup, word, written, true);
  const [only] = written;
  return only !== undefined && written.size === 1 ? only : 'unknown';
}

/** Finds the words of these cards. The ones of our own backup already say which card they are. */
export async function findWords(
  db: Db,
  userId: number,
  cards: readonly ImportedCard[],
  lookup: WordAttributionLookup,
): Promise<FoundWord[]> {
  const rules: Array<{ raw: string; word_id: number | null }> = await db.query(
    `SELECT raw, word_id FROM "UserVocabularyAlias" WHERE user_id = $1 AND raw = ANY($2::text[])`,
    [userId, cards.map((card) => card.word)],
  );
  const aliases: Aliases = new Map(rules.map((rule) => [rule.raw, rule.word_id]));
  const wanted = cards.map((card) => {
    const kept = parseStudyCardKey(card.key);
    // Without its note there is nothing to show of one that is of no word.
    if (kept) return kept.kind === 'card' && !card.look ? 'unknown' : kept;
    if (!card.word) return 'unknown';
    const id = wordIdOf(card, lookup, aliases);
    if (typeof id === 'string') return id;
    return {
      wordId: spokenWord(id),
      reading: cleanAnkiFieldValue(card.reading ?? card.word).cleaned,
      kind: card.byEar ? ('listening' as const) : undefined,
    };
  });
  const words = wanted.flatMap((word) => (typeof word === 'string' || word.kind === 'card' ? [] : [word]));
  const readings = await resolveReadings(db, words);
  const keys = new Map<(typeof wanted)[number], string>(
    words.flatMap((word, i) => {
      const reading = readings[i];
      return reading ? [[word, studyCardKey(word.wordId, reading, word.kind)] as const] : [];
    }),
  );
  return wanted.map((word, i) => {
    if (typeof word === 'string') return word;
    const key = word.kind === 'card' ? cards[i]?.key : keys.get(word);
    return key ? { wordId: word.wordId, key } : 'unknown';
  });
}
