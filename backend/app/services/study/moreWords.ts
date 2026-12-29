import type { DataSource } from 'typeorm';
import { loadDecks } from './decks';
import { inOrder, loadSupply, newWordsToday } from './newWords';
import { type StudyReader, vocabularyOf } from './session';
import { extraNewOn, type StudySettings, todayOf, updateStudySettings } from './settings';
import { isStopped, loadDay, usualNew } from './waiting';

/**
 * Lets `count` more new words in today, from the first decks that have them. Each deck keeps the ones that it gives, as
 * in Anki: they go away with it, and no other one gets them. Returns the settings with them.
 */
export async function askForMoreWords(
  db: DataSource,
  reader: StudyReader,
  settings: StudySettings,
  count: number,
): Promise<StudySettings> {
  const [vocabulary, decks] = await Promise.all([vocabularyOf(db, reader), loadDecks(db, reader.id)]);
  const day = await loadDay(db, reader.id, settings, decks);
  const supply = await loadSupply(db, reader.id, vocabulary, day, { more: count });
  // What today has already is no part of what they ask for.
  await newWordsToday(supply, day);
  const today = todayOf(settings);
  const extra = { ...extraNewOn(settings, today) };
  let left = count;
  for (const deckId of inOrder(decks)) {
    if (left === 0) break;
    if (isStopped(day.by.settingsOf(deckId), day.waiting.of(deckId))) continue;
    const { length: given } = await supply.take(deckId, left);
    if (given === 0) continue;
    // On top of what was done: the amount of the deck may have been lowered since.
    extra[deckId ?? 0] = Math.max(extra[deckId ?? 0] ?? 0, usualNew(day, deckId).over) + given;
    left -= given;
  }
  return updateStudySettings(db, reader.id, { options: { extraNew: { day: today, decks: extra } } });
}
