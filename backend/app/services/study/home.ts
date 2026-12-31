import type { StudyHome } from '@brigadasos/nadeshiko-shared/studyApi';
import type { DataSource } from 'typeorm';
import { deckState } from '@app/services/anki/deck/choice';
import type { StudyReader } from './session';
import type { StudySettings } from './settings';
import { studyCalendar } from './stats';
import { studySummary } from './summary';

/** All that the start page of the study area shows, as it is now. */
export async function studyHome(db: DataSource, reader: StudyReader, settings: StudySettings): Promise<StudyHome> {
  const { calendar: days, forecast } = settings.options;
  const [summary, calendar, anki] = await Promise.all([
    studySummary(db, reader, settings),
    days || forecast ? studyCalendar(db, reader.id, settings) : null,
    deckState(db, reader.id),
  ]);
  return { settings, summary, calendar, anki };
}
