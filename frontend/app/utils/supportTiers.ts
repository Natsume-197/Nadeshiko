import {
  CUSTOM_DICTIONARY_LIMITS,
  OPEN_REQUEST_LIMITS,
  REQUEST_BOOSTS_PER_MONTH,
  WORD_ALERT_LIMITS,
} from '@brigadasos/nadeshiko-shared/accountLimits';
import { MAX_SOURCES } from '@brigadasos/nadeshiko-shared/studyApi';
import { PATREON_URL } from '#shared/utils/socialLinks';

/**
 * The Patreon tiers as the site describes them: the Support page, and the hint on Developer settings.
 *
 * Monthly API quotas are enforced from the backend `Tier` table (seeded by the 1790800000000 migration, which
 * matches each one to its Patreon tier id), and no public endpoint returns that table, so a change to a tier's API
 * limit is made there and here together. Dictionary, request, word-alert, and boost counts come from
 * `@brigadasos/nadeshiko-shared/accountLimits`. The price is shown only; nothing matches on it.
 */
export interface SupportTier {
  /** Matches the backend `Tier.id` the Patreon tier earns. */
  quotaTierId: 'plus' | 'pro' | 'max';
  /** Matches the live Patreon tier ID (used for direct checkout links). */
  patreonTierId: string;
  /** Translation key under `support.tiers`. */
  key: 'seed' | 'flower' | 'nadeshiko';
  /** Shown untranslated next to the name, as on the Patreon page. */
  kanji: string;
  priceUsd: number;
  monthlyApiRequests: number;
  /** Content-request boosts a month; the backend `Tier.monthlyRequestBoosts` (task 49 migration) holds the same. */
  requestBoostsPerMonth: number;
  prioritySupport: boolean;
  priorityRequests: boolean;
  customThemes: boolean;
}

/**
 * What every paid tier adds on top of a free account, beyond the per-tier numbers above. The same
 * `@brigadasos/nadeshiko-shared/accountLimits` values the API enforces.
 */
export const PATRON_LIMITS = {
  customDictionaries: {
    free: CUSTOM_DICTIONARY_LIMITS.free.dictionaries,
    patron: CUSTOM_DICTIONARY_LIMITS.patron.dictionaries,
  },
  openRequests: { free: OPEN_REQUEST_LIMITS.free, patron: OPEN_REQUEST_LIMITS.patron },
  /** Patrons have no cap. */
  wordAlerts: { free: WORD_ALERT_LIMITS.free },
  /** Shows, lists and texts to study, in all their decks. */
  studySources: { free: MAX_SOURCES.free, patron: MAX_SOURCES.plus },
} as const;

/** The limit every account has without a membership; the backend `free` tier. */
export const FREE_MONTHLY_API_REQUESTS = 10_000;

export const SUPPORT_TIERS: readonly SupportTier[] = [
  {
    quotaTierId: 'plus',
    patreonTierId: '22710324',
    key: 'seed',
    kanji: '種',
    priceUsd: 5,
    monthlyApiRequests: 15_000,
    requestBoostsPerMonth: REQUEST_BOOSTS_PER_MONTH.seed,
    prioritySupport: false,
    priorityRequests: false,
    customThemes: true,
  },
  {
    quotaTierId: 'pro',
    patreonTierId: '28118736',
    key: 'flower',
    kanji: '花',
    priceUsd: 10,
    monthlyApiRequests: 30_000,
    requestBoostsPerMonth: REQUEST_BOOSTS_PER_MONTH.flower,
    prioritySupport: true,
    priorityRequests: false,
    customThemes: true,
  },
  {
    quotaTierId: 'max',
    patreonTierId: '30077695',
    key: 'nadeshiko',
    kanji: '撫子',
    priceUsd: 20,
    monthlyApiRequests: 60_000,
    requestBoostsPerMonth: REQUEST_BOOSTS_PER_MONTH.nadeshiko,
    prioritySupport: true,
    priorityRequests: true,
    customThemes: true,
  },
];

/** The campaign slug, taken from the public Patreon link so the two cannot drift. */
const PATREON_SLUG = new URL(PATREON_URL).pathname.replace(/^\/+|\/+$/g, '');

/** Official Patreon checkout URL for a specific tier (matches Patreon API v2 `tier.attributes.url`). */
export function tierCheckoutUrl(tier: SupportTier): string {
  return `https://www.patreon.com/checkout/${PATREON_SLUG}?rid=${tier.patreonTierId}`;
}

export const HIGHEST_MONTHLY_API_REQUESTS = Math.max(...SUPPORT_TIERS.map((tier) => tier.monthlyApiRequests));
