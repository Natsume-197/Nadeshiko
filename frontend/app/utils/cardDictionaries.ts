import type { StudyOptions } from '~/utils/study';
import { type CardSense, cardSenses, type DictionaryWord, type GlossPreference } from '~/utils/wordCard';

/** What one dictionary says of a word. */
export interface DictionaryPage {
  id: string;
  name: string;
  senses: CardSense[];
}

/** The dictionaries in the reader's own order for the cards. One added since they chose goes last, and is on. */
export function inCardOrder<T extends { id: string }>(
  dictionaries: readonly T[],
  chosen: StudyOptions['dictionaries'] | undefined,
): Array<T & { on: boolean }> {
  const place = new Map((chosen ?? []).map(({ id }, i) => [id, i]));
  const isOn = new Map((chosen ?? []).map(({ id, on }) => [id, on]));
  return dictionaries
    .map((one) => ({ ...one, on: isOn.get(one.id) ?? true }))
    .sort((a, b) => (place.get(a.id) ?? place.size) - (place.get(b.id) ?? place.size));
}

/** A page for each dictionary that has something to say of the word, however many they are. A word that is only in those
 * that are out of the cards shows them, rather than nothing. */
export function dictionaryPages(
  word: DictionaryWord,
  preference: GlossPreference,
  limit: number,
  chosen?: StudyOptions['dictionaries'],
): DictionaryPage[] {
  const entries = new Map<string, NonNullable<DictionaryWord['entries']>>();
  for (const entry of word.entries ?? [])
    entries.set(entry.dictionary, [...(entries.get(entry.dictionary) ?? []), entry]);
  const all = [...entries].flatMap(([id, own]) => {
    const senses = cardSenses({ ...word, entries: own }, preference, limit);
    const [first] = senses;
    return first ? [{ id, name: first.dictionary, senses }] : [];
  });
  const ordered = inCardOrder(all, chosen);
  const on = ordered.filter((page) => page.on);
  return (on.length > 0 ? on : ordered).map(({ id, name, senses }) => ({ id, name, senses }));
}
