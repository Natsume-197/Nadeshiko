import { isDeepStrictEqual } from 'node:util';
import { versionOf } from '@brigadasos/nadeshiko-shared/fsrs';
import type { ImportedSettings } from '@brigadasos/nadeshiko-shared/studyImport';
import type { Db } from '../db';
import { loadStudySettings, saveStudySettings, type StudySettings, type StudySettingsPatch } from '../settings';

/** The reader's settings before and after an import. */
export interface SettingsMove {
  was: StudySettings;
  now: StudySettings;
}

/** The options that an import can change. */
const OPTIONS = ['learningSteps', 'relearningSteps', 'longestWait', 'weekdayLoad', 'fsrs'] as const;

function patchOf(
  { learningSteps, relearningSteps, longestWait, weekdayLoad, weights, ...rest }: ImportedSettings,
  { options }: StudySettings,
): StudySettingsPatch {
  // Anki keeps weights for FSRS-6. They do not take a reader off the newer one they chose here.
  const fits = weights && versionOf(weights) >= options.fsrs;
  return {
    ...rest,
    ...(fits ? { weights, weightsFrom: 'import' } : {}),
    options: {
      ...(learningSteps ? { learningSteps } : {}),
      ...(relearningSteps ? { relearningSteps } : {}),
      ...(longestWait ? { longestWait } : {}),
      ...(weekdayLoad ? { weekdayLoad } : {}),
    },
  };
}

/**
 * Brings the settings of the other app, when the reader wants them. One without settings here gets them now either way:
 * the days of what comes in are counted on their clock.
 */
export async function bringSettings(
  db: Db,
  userId: number,
  settings: ImportedSettings | null,
  timeZone: string | null,
): Promise<SettingsMove> {
  const was = await loadStudySettings(db, userId);
  if (was.started && !settings) return { was, now: was };
  const clock = !was.started && timeZone ? { timeZone } : {};
  return { was, now: await saveStudySettings(db, userId, { ...(settings ? patchOf(settings, was) : {}), ...clock }) };
}

/** Whether the reader has chosen nothing since. The rest changes without them: the clock follows their device, and the
 * weights their answers. */
const isAsLeft = (left: StudySettings, is: StudySettings): boolean =>
  (['newPerDay', 'retention', 'dayStartHour'] as const).every((key) => is[key] === left[key]) &&
  (is.weightsFrom === 'fit' || isDeepStrictEqual(is.weights, left.weights)) &&
  isDeepStrictEqual({ ...is.options, ...left.options }, is.options);

/** The values of before, of the ones that the import set and are still like that. */
const back = <T extends object>(before: T, set: T, is: T, keys: ReadonlyArray<keyof T>) =>
  Object.fromEntries(
    keys.flatMap((key) =>
      !isDeepStrictEqual(before[key], set[key]) && isDeepStrictEqual(is[key], set[key]) ? [[key, before[key]]] : [],
    ),
  ) as Partial<T>;

/**
 * The settings undo will leave. Remaining cards have to be rebuilt with these, not with the imported clock still
 * stored: a last answer at 03:01 in America/Bogota is still yesterday when the day starts at 4, and already today
 * when it starts at 3.
 */
export function settingsAfterImportUndo(current: StudySettings, move: SettingsMove | undefined): StudySettings {
  if (!move) return current;
  const { was, now } = move;
  if (!was.started && isAsLeft(now, current)) return was;
  const patch = back(was, now, current, ['newPerDay', 'retention', 'dayStartHour', 'weights']);
  const options = back(was.options, now.options, current.options, OPTIONS);
  if (Object.keys({ ...patch, ...options }).length === 0) return current;
  return {
    ...current,
    ...patch,
    ...(patch.weights ? { weightsFrom: was.weightsFrom } : {}),
    options: { ...current.options, ...options },
  };
}

/** Puts back what an import changed and the reader has not changed since. */
export async function takeBackSettings(db: Db, userId: number, move: SettingsMove): Promise<void> {
  const { was, now } = move;
  const current = await loadStudySettings(db, userId);
  if (!was.started && isAsLeft(now, current)) {
    // One who has begun to study here meanwhile goes on.
    await db.query(
      `DELETE FROM "StudySettings" s
        WHERE s.user_id = $1 AND NOT EXISTS (SELECT 1 FROM "StudyCard" c WHERE c.user_id = s.user_id)
          AND NOT EXISTS (SELECT 1 FROM "StudySource" o WHERE o.user_id = s.user_id)`,
      [userId],
    );
    if (!(await loadStudySettings(db, userId)).started) return;
  }
  const restored = settingsAfterImportUndo(current, move);
  if (restored === current) return;
  await saveStudySettings(db, userId, {
    newPerDay: restored.newPerDay,
    retention: restored.retention,
    dayStartHour: restored.dayStartHour,
    weights: restored.weights,
    ...(restored.weights !== current.weights ? { weightsFrom: restored.weightsFrom } : {}),
    options: back(restored.options, current.options, current.options, OPTIONS),
  });
}
