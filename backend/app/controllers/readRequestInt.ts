/**
 * Integers for the session routes that are mounted by hand, outside the OpenAPI router.
 *
 * `Number('abc')` is NaN, and `Math.min(100, Math.max(1, NaN))` is still NaN. The vocabulary
 * lists passed that to SQL as LIMIT/OFFSET (9007da37). A missing value uses `fallback`. An
 * integer outside the range clamps, which is what those lists already did for `limit=9999`.
 * Anything else is null so the handler can answer 400.
 */
export function readBoundedInt(raw: unknown, bounds: { min: number; max: number; fallback: number }): number | null {
  if (raw === undefined || raw === null || raw === '') return bounds.fallback;
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const value = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isInteger(value)) return null;
  return Math.min(bounds.max, Math.max(bounds.min, value));
}

/** A positive integer, or null. Zero, negatives, and non-integers are null. */
export function readPositiveInt(raw: unknown): number | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const value = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isInteger(value) || value <= 0) return null;
  return value;
}
