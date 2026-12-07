import { readBoundedInt, readPositiveInt } from '@app/controllers/readRequestInt';
import { describe, expect, it } from 'vitest';

describe('readBoundedInt', () => {
  const bounds = { min: 1, max: 100, fallback: 40 };

  it('uses the fallback when the query omitted the value', () => {
    expect(readBoundedInt(undefined, bounds)).toBe(40);
    expect(readBoundedInt('', bounds)).toBe(40);
  });

  it('clamps an integer that is outside the range', () => {
    expect(readBoundedInt('9999', bounds)).toBe(100);
    expect(readBoundedInt('0', bounds)).toBe(1);
    expect(readBoundedInt('-4', { min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 })).toBe(0);
  });

  it('rejects the non-integers that used to become NaN in LIMIT', () => {
    // vocabularyController.ts at 9007da37: Math.min(100, Math.max(1, Number(req.query.limit ?? 40)))
    // Number('abc') is NaN, and Math.min/Math.max keep NaN, which then went to SQL.
    expect(readBoundedInt('abc', bounds)).toBeNull();
    expect(readBoundedInt('1.5', bounds)).toBeNull();
    expect(readBoundedInt(['40'], bounds)).toBeNull();
    expect(Number.isNaN(Math.min(100, Math.max(1, Number('abc'))))).toBe(true);
  });
});

describe('readPositiveInt', () => {
  it('accepts a path id and rejects zero', () => {
    expect(readPositiveInt('12')).toBe(12);
    expect(readPositiveInt(3)).toBe(3);
    expect(readPositiveInt('0')).toBeNull();
    expect(readPositiveInt('nope')).toBeNull();
    expect(readPositiveInt(undefined)).toBeNull();
  });
});
