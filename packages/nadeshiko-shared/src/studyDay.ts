/**
 * Study days. A day starts at an hour the reader picks (4:00 by default) on their own clock, so a session past
 * midnight still belongs to the evening it began in, and a clock change never moves the boundary.
 *
 * A day is a whole number: days since 1970-01-01 on the reader's calendar.
 */

export const DEFAULT_DAY_START_HOUR = 4;
export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;

/** Clock differences to remember, for all time zones together. */
const MAX_OFFSETS = 100_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** The clock on the wall at `ms`, written as if it were UTC. */
function wallClock(ms: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const { type, value } of formatterFor(timeZone).formatToParts(ms)) parts[type] = Number(value);
  return Date.UTC(
    parts.year ?? 1970,
    (parts.month ?? 1) - 1,
    parts.day ?? 1,
    parts.hour ?? 0,
    parts.minute ?? 0,
    parts.second ?? 0,
  );
}

const offsets = new Map<string, number | null>();

/** How far that clock is from UTC at `ms`. A long history asks this hundreds of thousands of times and `Intl` is slow,
 * so it is remembered for each day whose clock does not change (null: it does). */
export function offsetAt(ms: number, timeZone: string): number {
  if (timeZone === 'UTC') return 0;
  const day = Math.floor(ms / DAY_MS);
  const key = `${day} ${timeZone}`;
  let offset = offsets.get(key);
  if (offset === undefined) {
    const [start, end] = [day * DAY_MS, (day + 1) * DAY_MS];
    const first = wallClock(start, timeZone) - start;
    offset = wallClock(end, timeZone) - end === first ? first : null;
    if (offsets.size >= MAX_OFFSETS) offsets.clear();
    offsets.set(key, offset);
  }
  const second = Math.floor(ms / 1000) * 1000;
  return offset ?? wallClock(second, timeZone) - second;
}

/** The study day `ms` falls in. */
export function studyDayOf(ms: number, timeZone: string, dayStartHour: number): number {
  const wall = ms + offsetAt(ms, timeZone);
  const day = Math.floor(wall / DAY_MS);
  return new Date(wall).getUTCHours() < dayStartHour ? day - 1 : day;
}

/** When a study day begins. */
export function studyDayStart(day: number, timeZone: string, dayStartHour: number): number {
  const target = day * DAY_MS + dayStartHour * HOUR_MS;
  // The offset at a first guess, then at the corrected one: enough on either side of a clock change.
  let ms = target - offsetAt(target, timeZone);
  ms = target - offsetAt(ms, timeZone);
  // The chosen hour does not exist on the day clocks go forward: the day begins when they do. On the day they go back
  // it can come twice: the day begins with the first.
  if (studyDayOf(ms, timeZone, dayStartHour) < day) return ms + HOUR_MS;
  return studyDayOf(ms - HOUR_MS, timeZone, dayStartHour) === day ? ms - HOUR_MS : ms;
}

/** 0 (Sunday) to 6, for a study day. */
export function studyWeekday(day: number): number {
  return (((day + 4) % 7) + 7) % 7;
}

/** `2026-12-21`, for a study day. */
export function studyDayIso(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}
