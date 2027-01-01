import type { DataSource } from 'typeorm';
import type { StudyGlance } from '@brigadasos/nadeshiko-shared/studyApi';
import { deckWaiting } from '@app/services/anki/deck/choice';
import type { StudyReader } from './session';
import { todayOf, type StudySettings } from './settings';
import { studyDone, studyWaiting } from './summary';

/** Null for a reader who does not study. */
export async function studyGlance(
  db: DataSource,
  reader: StudyReader,
  settings: StudySettings,
): Promise<StudyGlance | null> {
  const [has]: Array<{ words: boolean; anki: boolean }> = await db.query(
    `SELECT EXISTS (SELECT 1 FROM "StudyCard" WHERE user_id = $1 AND removed_at IS NULL)
              OR EXISTS (SELECT 1 FROM "StudySource" s JOIN "StudyDeck" d ON d.id = s.deck_id AND d.removed_at IS NULL
                          WHERE s.user_id = $1 AND s.removed_at IS NULL) AS words,
            EXISTS (SELECT 1 FROM "AnkiDeck" WHERE user_id = $1) AS anki`,
    [reader.id],
  );
  if (!has?.words && !has?.anki) return null;
  const [here, inAnki, { today }] = await Promise.all([
    has.words ? studyWaiting(db, reader, settings) : null,
    has.anki ? deckWaiting(db, reader.id) : { due: 0, later: 0, fresh: 0, minutes: 0 },
    studyDone(db, reader.id, settings, todayOf(settings)),
  ]);
  const { due = 0, later = 0, newLeft = 0 } = here?.counts ?? {};
  return {
    minutes: here?.behind ? null : (here?.minutes ?? 0) + inAnki.minutes,
    due: due + later + inAnki.due + inAnki.later,
    fresh: newLeft + inAnki.fresh,
    done: today.words,
  };
}
