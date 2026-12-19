import { describe, expect, it } from 'vitest';
import { InvalidRequestError } from '@app/errors';
import { decodeKeysetCursor, encodeKeysetCursor, isKeysetInteger, isSortValues } from '@lib/cursor';

const forged = (cursor: unknown) =>
  Buffer.from(JSON.stringify({ kind: 'keyset', cursor }), 'utf8').toString('base64url');

describe('a keyset cursor from the client', () => {
  it('round-trips a value the server issued', () => {
    expect(decodeKeysetCursor(encodeKeysetCursor(12), isKeysetInteger)).toBe(12);
    expect(decodeKeysetCursor(encodeKeysetCursor([3.5, 'abc', null]), isSortValues)).toEqual([3.5, 'abc', null]);
  });

  // episodeController sent a string straight to `episode_number > :after`, and statsController turned it into
  // NaN for `rank > $2`; both were 500s.
  it.each([['abc'], [{ rank: 1 }], [1.5], [null]])('is a 400 when an integer cursor holds %j', (value) => {
    expect(() => decodeKeysetCursor(forged(value), isKeysetInteger)).toThrow(InvalidRequestError);
  });

  // A string whose length matched the sort reached Elasticsearch as `search_after`.
  it.each([['ab'], [[{ a: 1 }, 2]], [{ length: 2 }]])('is a 400 when a sort cursor holds %j', (value) => {
    expect(() => decodeKeysetCursor(forged(value), isSortValues)).toThrow(InvalidRequestError);
  });
});
