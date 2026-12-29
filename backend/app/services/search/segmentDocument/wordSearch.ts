/**
 * What a search needs to look words up whole (`wordForms.ts`): an index that has the fields, and the dictionary.
 * `wordAttributionLookup` is imported lazily: it reads the database config, whose schema leads back here.
 */

import { client, INDEX_NAME } from '@config/elasticsearch';
import { logger } from '@config/log';
import { lookupKeys, toKatakana } from '@app/services/dictionary/import/entries';
import { POS_FAMILY_ORDER, type PosFamily } from '@app/services/dictionary/jmdictTags';
import { writtenForms, type WordAttributionLookup } from './wordAttribution';

export interface WordSearch {
  /**
   * What the dictionary says a searched text is. A `word` is only ever found whole. An `expression` (also particles and
   * conjunctions: かもしれない, ので) is several words the parser does not always join, so its pieces may match in a row.
   * Undefined for anything else: a conjugated form, a name, a whole sentence.
   */
  typeOf(text: string): 'word' | 'expression' | undefined;
  /** An expression with an ending of its own: かもしれない is also かもしれません, ようにする is also ようにした. */
  conjugates(expression: string): boolean;
  /** The kanji a word searched in kana is usually written with: 分かる for わかる, and each homophone of はし. */
  kanjiFor(text: string): string[];
}

const JOINED_FAMILIES: readonly PosFamily[] = ['exp', 'prt', 'aux', 'conj'];
const maskOf = (families: readonly PosFamily[]) =>
  families.reduce((mask, family) => mask | (1 << POS_FAMILY_ORDER.indexOf(family)), 0);
const JOINED_MASK = maskOf(JOINED_FAMILIES);
const EXPRESSION_MASK = maskOf(['exp']);
const INFLECTED_MASK = maskOf(['verb', 'adj']);

export function wordSearchFrom(lookup: WordAttributionLookup): WordSearch {
  const idsOf = (text: string) => lookupKeys(text).flatMap((key) => lookup.lookup.get(key) ?? []);
  const commonest = (spelling: string) =>
    Math.max(0, ...idsOf(spelling).map((id) => lookup.words.get(id)?.perMillion ?? 0));
  return {
    kanjiFor(text) {
      const kana = toKatakana(text);
      const kanji = idsOf(text).flatMap((id) => {
        const word = lookup.words.get(id);
        if (!word || word.perMillion === 0) return [];
        const forms = writtenForms(word);
        // Another reading of a common spelling would bring that one in: 私 for わて, 者 for しゃ, 回る for みる.
        if (toKatakana(forms.find((form) => form.kana)?.text ?? '') !== kana) return [];
        return forms
          .filter((form) => !form.kana && form.usual && word.perMillion * 2 >= commonest(form.text))
          .map((form) => form.text);
      });
      return [...new Set(kanji)];
    },
    conjugates(expression) {
      return idsOf(expression).some((id) => {
        const flags = lookup.words.get(id)?.flags ?? 0;
        if ((flags & EXPRESSION_MASK) === 0) return false;
        // The dictionary marks かもしれない as an expression and no more.
        return (flags & INFLECTED_MASK) !== 0 || expression.endsWith('ない');
      });
    },
    typeOf(text) {
      const ids = idsOf(text);
      if (ids.length === 0) return undefined;
      return ids.some((id) => ((lookup.words.get(id)?.flags ?? 0) & JOINED_MASK) !== 0) ? 'expression' : 'word';
    },
  };
}

/** How long to trust the last look at the index: a reindex or a rollback swaps it under a running process. */
const INDEX_CHECK_MS = 60_000;
let index: { hasWords: boolean; checkedAt: number } | null = null;
let checking: Promise<void> | null = null;

/** `textJa.whole` exists only in an index built with the word fields filled, unlike a field added to a live index. */
async function checkIndex(): Promise<void> {
  try {
    const mapping = Object.values(await client.indices.getMapping({ index: INDEX_NAME }))[0]?.mappings;
    const textJa = mapping?.properties?.textJa as { fields?: Record<string, unknown> } | undefined;
    index = { hasWords: textJa?.fields?.whole !== undefined, checkedAt: Date.now() };
  } catch (error) {
    logger.warn({ err: error }, 'Could not check the search index for its word fields');
    index = { hasWords: index?.hasWords ?? false, checkedAt: Date.now() };
  } finally {
    checking = null;
  }
}

/** Undefined while the index has no word fields (deployed, not reindexed yet): searches then run as they did before. */
export async function loadWordSearch(): Promise<WordSearch | undefined> {
  if (!index || Date.now() - index.checkedAt >= INDEX_CHECK_MS) checking ??= checkIndex();
  if (!index) await checking;
  if (!index?.hasWords) return undefined;
  const { loadedWordAttributionLookup } = await import('./wordAttributionLookup');
  return wordSearchFrom(loadedWordAttributionLookup());
}
