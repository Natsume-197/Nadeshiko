/**
 * Whether a reader may use the i+N comprehension filter.
 *
 * Seed (the tier feature `smart-search`, which Patreon grants, including a Patreon trial) or an admin.
 * The level is part of the signature so a future exception has one place to live; today every level
 * follows the same rule. Profile, imports, and per-title coverage stay outside this check.
 */
export interface SmartSearchFilterAccess {
  unlimited?: boolean;
}

export const SMART_SEARCH_FILTER_LEVELS = [0, 1, 2, 3] as const;

export function isSmartSearchFilterAllowed(
  access: SmartSearchFilterAccess | null | undefined,
  _level?: number,
): boolean {
  return access?.unlimited === true;
}
