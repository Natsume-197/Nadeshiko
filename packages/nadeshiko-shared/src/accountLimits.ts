/**
 * Account limits the API enforces and the site states. One module, because the same numbers used to be copied into
 * `quotas.ts`, `supportTiers.ts`, word-alert rules, request allowances, and the translations, and the copies drifted:
 * dictionary tests still said "limit of 2" after the constant was 3 (7c69e3c9) and "limit of 3" after it was 5
 * (46a23309), and the translations still said 10 dictionaries and 10/30 open requests after the code said 15 and 5/15.
 *
 * Boosts granted per Patreon tier are also stored on `Tier.monthly_request_boosts`. Changing
 * `REQUEST_BOOSTS_PER_MONTH` needs a migration that updates those rows; this module is what the site displays and
 * what the request copy interpolates.
 */

const MIB = 1024 * 1024;

export const CUSTOM_DICTIONARY_LIMITS = {
  free: { dictionaries: 5, zipBytes: 60 * MIB, indexedBytes: 512 * MIB },
  patron: { dictionaries: 15, zipBytes: 95 * MIB, indexedBytes: 2 * 1024 * MIB },
} as const;

/** Open requests one account may have waiting, and how many it may file in a rolling day. */
export const OPEN_REQUEST_LIMITS = { free: 5, patron: 15, perDay: 5 } as const;

/** Active word alerts. Patrons are capped too; the support table used to call that unlimited. */
export const WORD_ALERT_LIMITS = { free: 20, patron: 100 } as const;

/** Votes one boost adds to a request's score. */
export const REQUEST_BOOST_WEIGHT = 5;

/** Monthly boosts for the Seed, Flower, and Nadeshiko tiers (`Tier.id` plus, pro, max). */
export const REQUEST_BOOSTS_PER_MONTH = { seed: 3, flower: 5, nadeshiko: 10 } as const;

export function zipMegabytes(bytes: number): number {
  return Math.round(bytes / MIB);
}
