import { isDeepStrictEqual } from 'node:util';
import type { DataSource } from 'typeorm';
import {
  DEFAULT_FSRS,
  DEFAULT_LEARN_AHEAD_MINUTES,
  DEFAULT_NEW_PER_DAY,
  DEFAULT_RETENTION,
  DEFAULT_STEPS,
  DEFAULT_TEMPLATE,
  MAX_INTERVAL_DAYS,
  MAX_NEW_PER_DAY,
  MAX_RETENTION,
  MIN_RETENTION,
  type NewWordsPlace,
  STRUGGLING_LAPSES,
  type StudyRules,
} from '@brigadasos/nadeshiko-shared/study';
import { DEFAULT_DAY_START_HOUR, isTimeZone, studyDayOf, studyDayStart } from '@brigadasos/nadeshiko-shared/studyDay';
import {
  FSRS_VERSIONS,
  type FsrsVersion,
  readWeights,
  usualWeights,
  versionOf,
} from '@brigadasos/nadeshiko-shared/fsrs';
import {
  dailyNew,
  BACK_SOUNDS,
  CARD_SETTINGS,
  type CardProfile,
  DRAG_ANSWERS,
  DECK_SETTINGS,
  type DeckSettings,
  FRONT_READINGS,
  FRONT_SOUNDS,
  NEW_WORD_ORDERS,
  OPTION_LIMITS,
  PICTURE_PLACES,
  PROFILE_LIMITS,
  SCENE_CHOICES,
  SOUND_SPEEDS,
  STUDY_FRONTS,
  ROUND_LATE,
  ROUND_LIMITS,
  STUDY_KEYS,
  STUDY_ORDERS,
  type OwnWeights,
  type StudyOptions as SharedOptions,
  type StudySettings as SharedSettings,
  type StudySettingsPatch as SharedPatch,
  TEXT_SIZES,
  WEIGHT_ORIGINS,
} from '@brigadasos/nadeshiko-shared/studyApi';
import { isRecord } from '@brigadasos/nadeshiko-shared/records';
import { changeStudy, type Db, sqlTime } from './db';

const NEW_WORD_PLACES: readonly NewWordsPlace[] = ['mixed', 'first', 'last'];

export interface StudyOptions extends SharedOptions {
  /** The last reminder that went out, and how many went in a row without an answer to any of them (`reminders.ts`). */
  reminded: { at: number; inRow: number } | null;
}

type WeightsByVersion = Partial<Record<FsrsVersion, OwnWeights>>;

export interface StudySettings extends SharedSettings {
  options: StudyOptions;
  /** What there is for the version of FSRS that they do not use, which is theirs again when they go back to it. */
  kept: WeightsByVersion;
}

const DEFAULT_OPTIONS: StudyOptions = {
  buttons: 2,
  front: 'word',
  frontReading: 'never',
  template: DEFAULT_TEMPLATE,
  picture: 'back',
  frontSound: 'none',
  backSound: 'scene',
  hideTranslation: true,
  pitch: true,
  rank: false,
  kanji: true,
  standing: false,
  dictionaries: null,
  textSize: 'normal',
  soundSpeed: 1,
  scenes: 'best',
  learningSteps: [...DEFAULT_STEPS],
  relearningSteps: [...DEFAULT_STEPS],
  learnAhead: DEFAULT_LEARN_AHEAD_MINUTES,
  order: 'due',
  weekdayLoad: [1, 1, 1, 1, 1, 1, 1],
  maxReviews: 0,
  countFails: false,
  pausedWait: false,
  pauseNewAbove: 0,
  newPlace: 'mixed',
  slipAt: STRUGGLING_LAPSES,
  slipPause: false,
  failsToday: 0,
  longestWait: 0,
  autoTimeZone: true,
  extraNew: null,
  catchUp: null,
  caughtUp: null,
  everything: null,
  reminder: null,
  reminded: null,
  fsrs: DEFAULT_FSRS,
  autoFit: true,
  newOrder: 'list',
  own: true,
  waits: true,
  swipe: true,
  swipeMouse: false,
  swipeLeft: 'again',
  swipeRight: 'good',
  vibrate: false,
  clock: false,
  showAfter: 0,
  failUnshown: false,
  failAfter: 0,
  restEvery: 0,
  rounds: null,
  keys: {},
  calendar: true,
  forecast: true,
  profiles: [],
  introduced: false,
};

const isNumber = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const isInteger = (value: unknown, min: number, max: number): value is number =>
  isNumber(value, min, max) && Number.isInteger(value);
const isStudyDay = (value: unknown): value is number => isInteger(value, 0, 1_000_000);
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isOneOf =
  (choices: readonly unknown[]) =>
  (value: unknown): boolean =>
    choices.includes(value);

/** Minutes of up to six learning steps, none longer than a day. */
const isSteps = (value: unknown): value is number[] =>
  Array.isArray(value) && value.length <= 6 && value.every((step) => isNumber(step, 0.1, 1440));

/** Keys as the browser names them, in lower case: one sign, or the name of a key without one. */
const isKey = (value: unknown): boolean =>
  typeof value === 'string' && (value === '' || value === ' ' || /^(?:\S|[a-z][a-z0-9]{1,19})$/u.test(value));

const isSpan = (value: unknown): boolean =>
  isRecord(value) && isInteger(value.from, 0, 8.64e15) && isInteger(value.until, value.from as number, 8.64e15);
const isRounds = (value: unknown): boolean =>
  isRecord(value) &&
  isSpan(value) &&
  isInteger(value.every, ...ROUND_LIMITS.every) &&
  (value.cards === null || isInteger(value.cards, ...ROUND_LIMITS.cards)) &&
  isOneOf(ROUND_LATE)(value.late) &&
  (value.extra === null || isSpan(value.extra));

const isExtraNew = (value: unknown): boolean =>
  isRecord(value) &&
  isStudyDay(value.day) &&
  isRecord(value.decks) &&
  Object.entries(value.decks).every(([id, count]) => /^\d{1,10}$/.test(id) && isInteger(count, 0, 9999));

/** More than any account can have. */
const MOST_DICTIONARIES = 50;
const isDictionaryOrder = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.length <= MOST_DICTIONARIES &&
  value.every(
    (one) => isRecord(one) && typeof one.id === 'string' && /^[\w:-]{1,64}$/.test(one.id) && isBoolean(one.on),
  ) &&
  new Set(value.map((one) => one.id)).size === value.length;

/** When a profile was made, which is its id. */
const isProfileId = (value: unknown): value is number => isInteger(value, 1, 8.64e15);
/** What a profile says of the cards, of all that is written of it. */
const readLook = (raw: unknown): CardProfile['look'] =>
  Object.fromEntries(
    CARD_SETTINGS.flatMap((key) =>
      isRecord(raw) && key in raw && OPTION_CHECKS[key](raw[key]) ? [[key, raw[key]]] : [],
    ),
  );
/** The ones that can be read. One loses what it says that is no choice any more, and not the rest. */
function readProfiles(raw: unknown): CardProfile[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((one) =>
    isRecord(one) && isProfileId(one.id) && typeof one.name === 'string'
      ? [{ id: one.id, name: one.name, look: readLook(one.look) }]
      : [],
  );
}
const isProfiles = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.length <= PROFILE_LIMITS.count &&
  value.every(
    ({ name }) =>
      typeof name === 'string' && name.trim() === name && name !== '' && [...name].length <= PROFILE_LIMITS.name,
  ) &&
  new Set(value.map(({ id }) => id)).size === value.length &&
  // Nothing in them is lost when they are read.
  isDeepStrictEqual(readProfiles(value), value);

const OPTION_CHECKS: { [K in keyof StudyOptions]: (value: unknown) => boolean } = {
  buttons: isOneOf([2, 4]),
  front: isOneOf(STUDY_FRONTS),
  frontReading: isOneOf(FRONT_READINGS),
  template: (value) => typeof value === 'string' && /^[a-z0-9-]{1,32}$/.test(value),
  picture: isOneOf(PICTURE_PLACES),
  frontSound: isOneOf(FRONT_SOUNDS),
  backSound: isOneOf(BACK_SOUNDS),
  hideTranslation: isBoolean,
  pitch: isBoolean,
  rank: isBoolean,
  kanji: isBoolean,
  standing: isBoolean,
  dictionaries: (value) => value === null || isDictionaryOrder(value),
  textSize: isOneOf(TEXT_SIZES),
  soundSpeed: isOneOf(SOUND_SPEEDS),
  scenes: isOneOf(SCENE_CHOICES),
  learningSteps: isSteps,
  relearningSteps: isSteps,
  learnAhead: (value) => isInteger(value, 0, OPTION_LIMITS.learnAhead),
  order: isOneOf(STUDY_ORDERS),
  weekdayLoad: (value) =>
    Array.isArray(value) && value.length === 7 && value.every((v) => isNumber(v, 0, 1)) && value.some((v) => v > 0),
  maxReviews: (value) => isInteger(value, 0, OPTION_LIMITS.maxReviews),
  countFails: isBoolean,
  pausedWait: isBoolean,
  pauseNewAbove: (value) => value === 'day' || isInteger(value, 0, OPTION_LIMITS.pauseNewAbove),
  newPlace: isOneOf(NEW_WORD_PLACES),
  slipAt: (value) => isInteger(value, 0, OPTION_LIMITS.slipAt),
  slipPause: isBoolean,
  failsToday: (value) => isInteger(value, 0, OPTION_LIMITS.failsToday),
  longestWait: (value) => isInteger(value, 0, OPTION_LIMITS.longestWait),
  autoTimeZone: isBoolean,
  extraNew: (value) => value === null || isExtraNew(value),
  catchUp: (value) =>
    value === null || (isRecord(value) && isInteger(value.perDay, 1, 9999) && isStudyDay(value.since)),
  caughtUp: (value) => value === null || isStudyDay(value),
  everything: (value) => value === null || isStudyDay(value),
  reminder: (value) => value === null || (isRecord(value) && isInteger(value.hour, 0, 23)),
  reminded: (value) =>
    value === null || (isRecord(value) && isInteger(value.at, 0, 8.64e15) && isInteger(value.inRow, 1, 1_000_000)),
  fsrs: isOneOf(FSRS_VERSIONS),
  autoFit: isBoolean,
  newOrder: isOneOf(NEW_WORD_ORDERS),
  own: isBoolean,
  waits: isBoolean,
  swipe: isBoolean,
  swipeMouse: isBoolean,
  swipeLeft: isOneOf(DRAG_ANSWERS),
  swipeRight: isOneOf(DRAG_ANSWERS),
  vibrate: isBoolean,
  clock: isBoolean,
  showAfter: (value) => isInteger(value, 0, OPTION_LIMITS.showAfter),
  failUnshown: isBoolean,
  failAfter: (value) => isInteger(value, 0, OPTION_LIMITS.failAfter),
  restEvery: (value) => isInteger(value, 0, OPTION_LIMITS.restEvery),
  rounds: (value) => value === null || isRounds(value),
  keys: (value) =>
    isRecord(value) && Object.entries(value).every(([name, key]) => isOneOf(STUDY_KEYS)(name) && isKey(key)),
  calendar: isBoolean,
  forecast: isBoolean,
  profiles: isProfiles,
  introduced: isBoolean,
};
const isNewPerDay = (value: unknown): value is number => isInteger(value, 0, MAX_NEW_PER_DAY);
const isRetention = (value: unknown): value is number => isNumber(value, MIN_RETENTION, MAX_RETENTION);

/** The options in `raw` that are valid, and whether anything in it was not. */
function readOptions(raw: unknown): { options: Partial<StudyOptions>; valid: boolean } {
  if (!isRecord(raw)) return { options: {}, valid: false };
  const options: Record<string, unknown> = {};
  let valid = true;
  for (const [key, value] of Object.entries(raw)) {
    const check = OPTION_CHECKS[key as keyof StudyOptions];
    if (check?.(value)) options[key] = value;
    else valid = false;
  }
  return { options: options as Partial<StudyOptions>, valid };
}

/** The options that are stored of a reader. */
const readStored = (raw: unknown): Partial<StudyOptions> => ({
  ...readOptions(raw ?? {}).options,
  ...(isRecord(raw) && raw.profiles ? { profiles: readProfiles(raw.profiles) } : {}),
});

/** `byVersion` is what there is for each version from now on, the one in use among them. */
export type StudySettingsPatch = SharedPatch<Omit<StudySettings, 'kept'>> & { byVersion?: WeightsByVersion };

/** A settings change from the site, or null when any part of it is not valid. */
export function readSettingsPatch(raw: unknown): StudySettingsPatch | null {
  if (!isRecord(raw)) return null;
  const patch: StudySettingsPatch = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'newPerDay' && isNewPerDay(value)) patch.newPerDay = value;
    else if (key === 'retention' && isRetention(value)) patch.retention = value;
    else if (key === 'dayStartHour' && isInteger(value, 0, 23)) patch.dayStartHour = value;
    else if (key === 'timeZone' && isTimeZone(value)) patch.timeZone = value;
    else if (key === 'weights' && (value === null || readWeights(value))) {
      patch.weights = value === null ? null : readWeights(value);
    } else if (key === 'options') {
      const { options, valid } = readOptions(value);
      if (!valid) return null;
      patch.options = options;
    } else return null;
  }
  return patch;
}

type DeckSetting = (typeof DECK_SETTINGS)[number];

const isDeckSetting = (key: string): key is DeckSetting => DECK_SETTINGS.includes(key as DeckSetting);
function suitsDeck(key: DeckSetting, value: unknown): boolean {
  if (key === 'newPerDay') return isNewPerDay(value);
  if (key === 'profile') return isProfileId(value);
  // Without it they are as they were there, so there is nothing else to say.
  if (key === 'asInAnki') return value === false;
  return key === 'retention' ? isRetention(value) : OPTION_CHECKS[key](value);
}

/** What a deck decides for itself, of all that is written of it. */
export function readDeckSettings(raw: unknown): DeckSettings {
  const settings = Object.entries(isRecord(raw) ? raw : {});
  return Object.fromEntries(settings.filter(([key, value]) => isDeckSetting(key) && suitsDeck(key, value)));
}

/** A change of that: what it decides from now on, and what it leaves to the settings of the reader, which comes as
 * null. Null when any part of it is not valid. */
export function readDeckPatch(raw: unknown): { own: DeckSettings; usual: string[] } | null {
  if (!isRecord(raw)) return null;
  const entries = Object.entries(raw);
  if (!entries.every(([key, value]) => isDeckSetting(key) && (value === null || suitsDeck(key, value)))) return null;
  return {
    own: Object.fromEntries(entries.filter(([, value]) => value !== null)),
    usual: entries.filter(([, value]) => value === null).map(([key]) => key),
  };
}

/** What is stored of a reader, all null before they choose anything, and the buttons they use in their Anki. */
interface SettingsRow {
  started: boolean;
  new_per_day: number | null;
  retention: number | null;
  time_zone: string | null;
  day_start_hour: number | null;
  weights: number[] | null;
  weights_from: string | null;
  weights_at: Date | null;
  weights_reviews: number | null;
  weights_looked_at: Date | null;
  weights_kept: WeightsByVersion | null;
  options: unknown;
  anki_buttons: number | null;
}

async function loadRow(db: Db, userId: number): Promise<SettingsRow | undefined> {
  const [row]: SettingsRow[] = await db.query(
    `SELECT s.user_id IS NOT NULL AS started, s.new_per_day, s.retention, s.time_zone, s.day_start_hour, s.weights,
            s.weights_from, s.weights_at, s.weights_reviews, s.weights_looked_at, s.weights_kept, s.options,
            (SELECT max((rules->>'buttons')::int) FROM "AnkiDeck" WHERE user_id = reader.id) AS anki_buttons
       FROM (SELECT $1::int AS id) reader
       LEFT JOIN "StudySettings" s ON s.user_id = reader.id`,
    [userId],
  );
  return row;
}

function settingsOf(row: SettingsRow | undefined): StudySettings {
  const weights = readWeights(row?.weights);
  return {
    newPerDay: row?.new_per_day ?? DEFAULT_NEW_PER_DAY,
    retention: row?.retention ?? DEFAULT_RETENTION,
    timeZone: isTimeZone(row?.time_zone) ? row.time_zone : 'UTC',
    dayStartHour: row?.day_start_hour ?? DEFAULT_DAY_START_HOUR,
    weights,
    weightsFrom: weights ? (WEIGHT_ORIGINS.find((origin) => origin === row?.weights_from) ?? 'hand') : null,
    weightsAt: weights ? (row?.weights_at?.getTime() ?? null) : null,
    weightsReviews: row?.weights_reviews ?? 0,
    weightsLookedAt: row?.weights_looked_at?.getTime() ?? null,
    kept: row?.weights_kept ?? {},
    options: {
      ...DEFAULT_OPTIONS,
      // One session has the cards of both, and the same buttons for all of them.
      ...(row?.anki_buttons === 4 ? { buttons: 4 } : {}),
      ...readStored(row?.options),
      ...(weights ? { fsrs: versionOf(weights) } : {}),
    },
    started: row?.started ?? false,
  };
}

export const loadStudySettings = async (db: Db, userId: number): Promise<StudySettings> =>
  settingsOf(await loadRow(db, userId));

/** Puts every waiting card at the start of the same calendar day on another clock. Worked out here and not in SQL:
 * Postgres does not know every time zone name a browser reports (Asia/Calcutta, Europe/Kiev). */
async function moveDays(db: Db, userId: number, before: StudySettings, after: StudySettings): Promise<void> {
  const rows: Array<{ due_at: Date }> = await db.query(
    `SELECT DISTINCT due_at FROM "StudyCard" WHERE user_id = $1 AND state = 2`,
    [userId],
  );
  if (rows.length === 0) return;
  const moved = rows.map(({ due_at }) =>
    studyDayStart(
      studyDayOf(due_at.getTime(), before.timeZone, before.dayStartHour),
      after.timeZone,
      after.dayStartHour,
    ),
  );
  await db.query(
    `UPDATE "StudyCard" c SET due_at = v.due_at
       FROM unnest($2::timestamptz[], $3::timestamptz[]) AS v(was, due_at)
      WHERE c.user_id = $1 AND c.state = 2 AND date_trunc('milliseconds', c.due_at) = v.was`,
    [userId, rows.map((row) => row.due_at.toISOString()), moved.map((ms) => new Date(ms).toISOString())],
  );
}

type SettingsChange = StudySettingsPatch | ((before: StudySettings) => StudySettingsPatch);

/**
 * Saves a change and returns the settings after it. Moving the clock keeps every waiting card on its calendar day:
 * a card due on Friday is still due on Friday, from the new start of that day.
 */
export async function updateStudySettings(
  dataSource: DataSource,
  userId: number,
  change: SettingsChange,
): Promise<StudySettings> {
  return changeStudy(dataSource, userId, (db) => saveStudySettings(db, userId, change));
}

const NO_WEIGHTS: OwnWeights = {
  weights: null,
  weightsFrom: null,
  weightsAt: null,
  weightsReviews: 0,
  weightsLookedAt: null,
};

/** What there is for each version of FSRS, the one in use among them. */
export function weightsByVersion(settings: StudySettings): WeightsByVersion {
  // The settings that an older import wrote down to go back to them say nothing of the last two.
  const { weights, weightsFrom, weightsAt, weightsReviews, options, weightsLookedAt = null, kept = {} } = settings;
  return { ...kept, [options.fsrs]: { weights, weightsFrom, weightsAt, weightsReviews, weightsLookedAt } };
}

/** What there is for this version, in use from now on, and what is kept for the other one. */
export function weightsIn(fsrs: FsrsVersion, byVersion: WeightsByVersion): OwnWeights & Pick<StudySettings, 'kept'> {
  const kept: WeightsByVersion = {};
  for (const version of FSRS_VERSIONS) {
    const own = byVersion[version];
    if (version !== fsrs && own && (own.weights || own.weightsReviews > 0)) kept[version] = own;
  }
  return { ...(byVersion[fsrs] ?? NO_WEIGHTS), kept };
}

/** The weights after a change, and the version of FSRS they are of. New ones choose it. With another version the reader
 * goes on with what there is for that one, or with its usual ones. */
function weightsAfter(before: StudySettings, patch: StudySettingsPatch) {
  const { weights, byVersion = weightsByVersion(before) } = patch;
  const fsrs = weights ? versionOf(weights) : (patch.options?.fsrs ?? before.options.fsrs);
  if (weights === undefined) return { fsrs, ...weightsIn(fsrs, byVersion) };
  const own = weights && { weights, weightsFrom: patch.weightsFrom ?? 'hand', weightsAt: Date.now() };
  return { fsrs, ...weightsIn(fsrs, { ...byVersion, [fsrs]: { ...NO_WEIGHTS, ...own } }) };
}

/** The same as part of a change already under way. Other weights, or another FSRS, leave the last look at the reader
 * without effect: the memory of their cards has to be worked out again (`memoryFit.ts`). */
export async function saveStudySettings(db: Db, userId: number, change: SettingsChange): Promise<StudySettings> {
  const row = await loadRow(db, userId);
  const before = settingsOf(row);
  const patch = typeof change === 'function' ? change(before) : change;
  const { fsrs, ...weights } = weightsAfter(before, patch);
  const { byVersion: _, ...rest } = patch;
  const after: StudySettings = {
    ...before,
    ...rest,
    ...weights,
    options: { ...before.options, ...patch.options, fsrs },
    started: true,
  };
  // What nobody has chosen is not stored: it goes on being the usual, or what they do in their Anki.
  const chosen = { ...readStored(row?.options), ...patch.options, fsrs };
  const sameMemory = fsrs === before.options.fsrs && isDeepStrictEqual(before.weights, after.weights);
  // A reminder whose hour has just come waits for the job that sends it: another change must not put it off a day.
  const sameReminder =
    before.options.reminder?.hour === after.options.reminder?.hour && before.timeZone === after.timeZone;
  await db.query(
    `INSERT INTO "StudySettings" (user_id, new_per_day, retention, time_zone, day_start_hour, weights, options,
                                  weights_from, weights_at, remind_at, weights_checked_at, weights_reviews,
                                  weights_looked_at, weights_kept)
     VALUES ($1, $2, $3, $4, $5, $6::double precision[], $7::jsonb, $8, $9, $10, now(), $13, $14, $15::jsonb)
     ON CONFLICT (user_id) DO UPDATE SET
       new_per_day = EXCLUDED.new_per_day, retention = EXCLUDED.retention, time_zone = EXCLUDED.time_zone,
       day_start_hour = EXCLUDED.day_start_hour, weights = EXCLUDED.weights, options = EXCLUDED.options,
       weights_from = EXCLUDED.weights_from, weights_at = EXCLUDED.weights_at,
       remind_at = CASE WHEN $11 THEN COALESCE("StudySettings".remind_at, EXCLUDED.remind_at)
                        ELSE EXCLUDED.remind_at END,
       weights_checked_at = CASE WHEN $12 THEN "StudySettings".weights_checked_at END,
       weights_reviews = EXCLUDED.weights_reviews, weights_looked_at = EXCLUDED.weights_looked_at,
       weights_kept = EXCLUDED.weights_kept,
       updated_at = now()`,
    [
      userId,
      after.newPerDay,
      after.retention,
      after.timeZone,
      after.dayStartHour,
      after.weights,
      JSON.stringify(chosen),
      after.weightsFrom,
      sqlTime(after.weightsAt),
      sqlTime(nextReminder(after)),
      sameReminder,
      sameMemory,
      after.weightsReviews,
      sqlTime(after.weightsLookedAt),
      JSON.stringify(after.kept),
    ],
  );
  if (before.timeZone !== after.timeZone || before.dayStartHour !== after.dayStartHour) {
    await moveDays(db, userId, before, after);
  }
  return after;
}

/** The next time the reader's clock strikes the hour of their reminder. */
export function nextReminder(settings: StudySettings, now = Date.now()): number | null {
  const { reminder } = settings.options;
  if (!reminder) return null;
  // The same arithmetic as the start of a study day, with the reminder's hour in its place.
  return studyDayStart(studyDayOf(now, settings.timeZone, reminder.hour) + 1, settings.timeZone, reminder.hour);
}

export function rulesOf(settings: StudySettings): StudyRules {
  const { learningSteps, relearningSteps, weekdayLoad, failsToday, longestWait } = settings.options;
  return {
    weights: settings.weights ?? usualWeights(settings.options.fsrs),
    retention: settings.retention,
    learningSteps,
    relearningSteps,
    maxIntervalDays: longestWait || MAX_INTERVAL_DAYS,
    timeZone: settings.timeZone,
    dayStartHour: settings.dayStartHour,
    ...(weekdayLoad.some((share) => share !== 1) ? { weekdayLoad } : {}),
    ...(failsToday > 0 ? { failsToday } : {}),
  };
}

type Clock = Pick<StudySettings, 'timeZone' | 'dayStartHour'>;
/** The study day of a moment. */
export const dayOf = ({ timeZone, dayStartHour }: Clock, at: number): number => studyDayOf(at, timeZone, dayStartHour);
export const todayOf = (settings: Clock, now = Date.now()): number => dayOf(settings, now);
/** When a study day begins, as Postgres takes it: worked out here because it does not know every time zone a browser
 * sends. */
export const startOfDay = ({ timeZone, dayStartHour }: Clock, day: number): string =>
  new Date(studyDayStart(day, timeZone, dayStartHour)).toISOString();

/** What a session says besides its cards, for the page to go on by itself. */
export const sessionFrame = (settings: StudySettings, now = Date.now()) => ({
  settings,
  rules: rulesOf(settings),
  today: todayOf(settings, now),
  now,
});

/** New words that a deck, or all of them, have left on a study day, with `done` of them begun and `saved` ones waiting, which go before the
 * ones of its sources. A day set to "None" in Easy days brings only those. None at all while they catch up after a
 * break. */
export function newLeftOf(settings: StudySettings, day: number, done: number, saved: number): number {
  if (settings.options.catchUp) return 0;
  return Math.max(0, Math.min(settings.newPerDay - done, Math.max(saved, dailyNew(settings, day) - done)));
}

/** The extra words asked for on a study day, by deck. */
export const extraNewOn = ({ options: { extraNew } }: StudySettings, day: number): Record<number, number> =>
  extraNew?.day === day ? extraNew.decks : {};

/** New words left of the `asked` ones that the reader wanted on top of the usual ones, with `begun` of them already. */
export const extraLeftOf = (settings: StudySettings, asked: number, begun: number): number =>
  settings.options.catchUp ? 0 : Math.max(0, asked - begun);
