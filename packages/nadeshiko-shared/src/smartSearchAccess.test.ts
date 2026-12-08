import { describe, expect, it } from 'vitest';
import {
  FREE_DAILY_SMART_SEARCH_LIMIT,
  isSmartSearchFilterAllowed,
  SMART_SEARCH_FILTER_LEVELS,
} from './smartSearchAccess';

describe('isSmartSearchFilterAllowed', () => {
  it('allows every i+N level for Seed or admin, and denies everyone else', () => {
    for (const level of SMART_SEARCH_FILTER_LEVELS) {
      expect(isSmartSearchFilterAllowed({ unlimited: true }, level)).toBe(true);
      expect(isSmartSearchFilterAllowed({ unlimited: false }, level)).toBe(false);
    }
    expect(isSmartSearchFilterAllowed(null, 1)).toBe(false);
    expect(isSmartSearchFilterAllowed(undefined, 1)).toBe(false);
  });

  it('offers 10 free i+N searches a day', () => {
    expect(FREE_DAILY_SMART_SEARCH_LIMIT).toBe(10);
  });
});
