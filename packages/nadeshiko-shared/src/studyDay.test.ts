import { describe, expect, it } from 'vitest';
import { isTimeZone, studyDayIso, studyDayOf, studyDayStart, studyWeekday } from './studyDay';

const at = (iso: string) => Date.parse(iso);

describe('study days', () => {
  it('keeps a session past midnight in the evening it began', () => {
    const evening = studyDayOf(at('2026-12-21T23:30:00-05:00'), 'America/Bogota', 4);
    expect(studyDayIso(evening)).toBe('2026-12-21');
    expect(studyDayOf(at('2026-12-22T03:59:00-05:00'), 'America/Bogota', 4)).toBe(evening);
    expect(studyDayOf(at('2026-12-22T04:00:00-05:00'), 'America/Bogota', 4)).toBe(evening + 1);
  });

  it('starts at the chosen hour on both sides of a clock change', () => {
    // Madrid: clocks go forward on 2026-03-29 and back on 2026-10-25.
    for (const [day, start] of [
      ['2026-03-28', '2026-03-28T04:00:00+01:00'],
      ['2026-03-29', '2026-03-29T04:00:00+02:00'],
      ['2026-10-24', '2026-10-24T04:00:00+02:00'],
      ['2026-10-25', '2026-10-25T04:00:00+01:00'],
    ] as const) {
      const number = Date.parse(`${day}T00:00:00Z`) / 86_400_000;
      expect(new Date(studyDayStart(number, 'Europe/Madrid', 4)).toISOString()).toBe(new Date(start).toISOString());
    }
  });

  it('begins when the clock jumps, if the chosen hour does not exist that day', () => {
    const day = Date.parse('2026-03-29T00:00:00Z') / 86_400_000;
    expect(new Date(studyDayStart(day, 'Europe/Madrid', 2)).toISOString()).toBe('2026-03-29T01:00:00.000Z');
  });

  it('is its own inverse in every kind of zone, all year', () => {
    const first = Date.parse('2026-01-01T00:00:00Z') / 86_400_000;
    for (const zone of [
      'UTC',
      'Asia/Tokyo',
      'America/New_York',
      'America/Havana',
      'Europe/Madrid',
      'Australia/Lord_Howe',
      'Asia/Kathmandu',
      'Pacific/Kiritimati',
    ]) {
      for (let day = first; day < first + 365; day += 1) {
        for (const hour of [0, 1, 2, 4]) {
          const start = studyDayStart(day, zone, hour);
          expect(studyDayOf(start, zone, hour)).toBe(day);
          expect(studyDayOf(start - 1, zone, hour)).toBe(day - 1);
        }
      }
    }
  });

  it('knows weekdays and zones', () => {
    expect(studyWeekday(Date.parse('2026-12-20T00:00:00Z') / 86_400_000)).toBe(0);
    expect(studyWeekday(Date.parse('2026-12-26T00:00:00Z') / 86_400_000)).toBe(6);
    expect(isTimeZone('Asia/Tokyo')).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
    expect(isTimeZone(5)).toBe(false);
  });
});
