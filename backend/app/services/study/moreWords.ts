import type { DataSource } from 'typeorm';
import { loadDecks } from './decks';
import { inOrder, loadSupply, newWordsToday } from './newWords';
import { type StudyReader, vocabularyOf } from './session';
import { extraNewOn, type StudySettings, todayOf, updateStudySettings } from './settings';
import { isStoppedNow, loadDay, withExtra } from './waiting';

/**
 * Lets `count` more new words in today, from the first decks that have them or, with `only`, from that one. They go away
 * with the deck that gives them. Returns the settings with them.
 */
export async function askForMoreWords(
  db: DataSource,
  reader: StudyReader,
  settings: StudySettings,
  count: number,
  only: number | null = null,
): Promise<StudySettings> {
  const [vocabulary, decks] = await Promise.all([vocabularyOf(db, reader), loadDecks(db, reader.id)]);
  const day = await loadDay(db, reader.id, settings, decks);
  const supply = await loadSupply(db, reader, vocabulary, day, { more: count });
  // What today has already is no part of what they ask for.
  await newWordsToday(supply, day);
  const today = todayOf(settings);
  let extra = extraNewOn(settings, today);
  let left = count;
  for (const deckId of only === null ? inOrder(decks) : decks.flatMap(({ id }) => (id === only ? id : []))) {
    if (left === 0) break;
    if (isStoppedNow(day, deckId)) continue;
    const { length: given } = await supply.take(deckId, left);
    if (given === 0) continue;
    extra = withExtra(day, extra, deckId, given);
    left -= given;
  }
  return updateStudySettings(db, reader.id, { options: { extraNew: { day: today, decks: extra } } });
}
