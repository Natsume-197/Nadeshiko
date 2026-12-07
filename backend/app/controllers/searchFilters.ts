import { Media } from '@app/models';
import { AppDataSource } from '@config/database';
import { AccessDeniedError, InvalidRequestError } from '@app/errors';
import { resolveSearchableGrammarSlugs } from '@app/services/grammar/store';
import {
  claimGrammarComboTrial,
  grammarComboKey,
  isPublicGrammarDemo,
  resolveGrammarAccess,
} from '@app/services/search/grammarAccess';
import type { t_MediaFilterItem, t_SearchFilters } from 'generated/models';
import type { Request } from 'express';
import { isSessionAdmin } from '@app/middleware/authorization';

type MediaInfoMap = Awaited<ReturnType<typeof Media.getMediaInfoMap>>['results'];

/** How many unresolved identifiers an error message names before it trails off. */
const MAX_REPORTED_UNKNOWN_MEDIA = 5;

/** Hidden and deleted segments are moderation state, visible only to an admin at a browser. Every other caller,
 * including the frontend proxy's master key and admin-owned keys, gets live segments whatever it asked for. */
export function clampSegmentStatus<TFilters extends t_SearchFilters>(
  filters: TFilters | undefined,
  req: Pick<Request, 'auth' | 'user'>,
): TFilters | undefined {
  if (isSessionAdmin(req)) return filters;
  return { ...filters, status: ['ACTIVE'] } as TFilters;
}

/**
 * What the response says about a grammar combination (`X-Grammar-Access`), so the site can mark what was and was not
 * applied: `patron` and `trial` searched it whole; `limited-*` gated the grammar filter.
 */
export const GRAMMAR_ACCESS_HEADER = 'X-Grammar-Access';
export type GrammarAccessOutcome = 'patron' | 'trial' | 'limited-patreon' | 'limited-sign-in';

/** True when {@link resolveGrammarFilterSlugs} gated the request on the site rather than applying the grammar filter. */
export function isGrammarAccessLimited(req: Request): boolean {
  const header = req.res?.getHeader(GRAMMAR_ACCESS_HEADER);
  return header === 'limited-patreon' || header === 'limited-sign-in';
}

/**
 * Gate a resolved grammar filter: grammar search (one point, multiple points, or exclusions) is for patrons, and
 * a signed-in account gets five distinct grammar searches a day for free. Public home-page demo queries bypass the
 * gate so landing-page examples return real filtered results without signing in or spending a trial. On the site a
 * limited search drops the grammar filter so a shared link still shows results; an API caller is refused, so a filter
 * never silently widens. The outcome goes out as {@link GRAMMAR_ACCESS_HEADER}.
 */
async function gateGrammarCombination(
  grammar: string[],
  grammarExclude: string[],
  grammarWords: Readonly<Record<string, string>>,
  req: Request,
): Promise<{ grammar: string[]; grammarExclude: string[] }> {
  if (grammar.length + grammarExclude.length === 0) return { grammar, grammarExclude };
  if (isPublicGrammarDemo(grammar, grammarExclude, grammarWords)) return { grammar, grammarExclude };

  const access = await resolveGrammarAccess(req);
  let outcome: GrammarAccessOutcome;
  if (access.patron) outcome = 'patron';
  else if (
    access.userId &&
    (await claimGrammarComboTrial(AppDataSource, access.userId, grammarComboKey(grammar, grammarExclude)))
  ) {
    outcome = 'trial';
  } else outcome = access.userId ? 'limited-patreon' : 'limited-sign-in';

  req.res?.setHeader(GRAMMAR_ACCESS_HEADER, outcome);
  if (outcome === 'patron' || outcome === 'trial') return { grammar, grammarExclude };

  if (!access.viaWeb) {
    throw new AccessDeniedError(
      access.userId
        ? "Grammar search needs an active Patreon membership; today's 5 free searches are already used."
        : 'Grammar search needs an active Patreon membership.',
    );
  }
  return { grammar: [], grammarExclude: [] };
}

/** Resolve grammar slugs to canonical searchable slugs (`search_as ?? slug`) and reject unknown or non-searchable
 * slugs so an invalid grammar filter never silently widens a search; then gate a combination (see
 * {@link gateGrammarCombination}). */
export async function resolveGrammarFilterSlugs<TFilters extends t_SearchFilters>(
  filters: TFilters | undefined,
  req: Request,
): Promise<TFilters | undefined> {
  const hasRequired = Boolean(filters?.grammar?.length);
  const hasExcluded = Boolean(filters?.grammarExclude?.length);
  const words = Object.entries(filters?.grammarWords ?? {});
  if (words.some(([slug, word]) => !filters?.grammar?.includes(slug) || !word.trim() || /\s/u.test(word.trim()))) {
    throw new InvalidRequestError(
      'Each grammarWords key must be a required grammar slug, with one dictionary-form word.',
    );
  }
  if (!filters || (!hasRequired && !hasExcluded)) return filters;

  const resolve = async (field: 'grammar' | 'grammarExclude'): Promise<string[] | undefined> => {
    const slugs = filters[field];
    if (!slugs || slugs.length === 0) return slugs;
    const { resolved, unknown, nonSearchable } = await resolveSearchableGrammarSlugs(AppDataSource, slugs);
    if (unknown.length > 0) {
      throw new InvalidRequestError(`Unknown grammar point in filters.${field}: ${unknown.join(', ')}`);
    }
    if (nonSearchable.length > 0) {
      throw new InvalidRequestError(`Grammar point is not searchable in filters.${field}: ${nonSearchable.join(', ')}`);
    }
    return resolved;
  };

  const [grammar, grammarExclude] = await Promise.all([resolve('grammar'), resolve('grammarExclude')]);
  // Requiring and ruling out the same point can only ever answer nothing: say so rather than search for it.
  const both = (grammar ?? []).filter((slug) => grammarExclude?.includes(slug));
  if (both.length > 0) {
    throw new InvalidRequestError(`Grammar point is both required and excluded: ${both.join(', ')}`);
  }

  // Counted after resolving, so 〜ている ① and ② -- one point searched -- are not a combination.
  const canonicalWords: Record<string, string> = {};
  for (const [slug, word] of words) {
    const { resolved } = await resolveSearchableGrammarSlugs(AppDataSource, [slug]);
    const canonical = resolved[0];
    if (canonical) {
      const normalized = word.normalize('NFKC').trim();
      if (canonicalWords[canonical] && canonicalWords[canonical] !== normalized) {
        throw new InvalidRequestError('Conflicting words for the same grammar point.');
      }
      canonicalWords[canonical] = normalized;
    }
  }
  const gated = await gateGrammarCombination(grammar ?? [], grammarExclude ?? [], canonicalWords, req);
  return {
    ...filters,
    ...(words.length
      ? {
          grammarWords: Object.fromEntries(
            Object.entries(canonicalWords).filter(([slug]) => gated.grammar.includes(slug)),
          ),
        }
      : {}),
    ...(grammar ? { grammar: gated.grammar } : {}),
    ...(grammarExclude ? { grammarExclude: gated.grammarExclude } : {}),
  };
}

/** Resolve public ids into a copy, leaving the request body intact for callers that need the original filter. */
export async function resolveMediaFilterIds<TFilters extends t_SearchFilters>(
  filters?: TFilters,
): Promise<ResolvedSearchFilters<TFilters> | undefined> {
  // No media filter means nothing to resolve; the result is vacuously resolved.
  if (!filters?.media) return filters as ResolvedSearchFilters<TFilters> | undefined;

  const { include, exclude } = filters.media;
  const hasItems = (include && include.length > 0) || (exclude && exclude.length > 0);
  if (!hasItems) return filters as ResolvedSearchFilters<TFilters>;

  const mediaInfo = await Media.getMediaInfoMap();
  const identifiers = buildMediaIdentifierIndex(mediaInfo.results);

  return {
    ...filters,
    media: {
      ...filters.media,
      ...(include ? { include: resolveIncludeItems(include, identifiers) } : {}),
      ...(exclude ? { exclude: resolveExcludeItems(exclude, identifiers) } : {}),
    },
  } as ResolvedSearchFilters<TFilters>;
}

/** Only `RELEVANCE` needs preference tie-breaking; explicit ordering and unresolvable saved titles must not be
 * changed into a preference sort. */
export async function resolvePreferredMediaIds(
  sort: { mode?: string } | undefined,
  preferMedia: string[] | undefined,
): Promise<ReadonlySet<number>> {
  if (!preferMedia || preferMedia.length === 0) return EMPTY_PREFERRED_MEDIA;

  const mode = sort?.mode?.toUpperCase();
  if (mode && mode !== 'RELEVANCE') return EMPTY_PREFERRED_MEDIA;

  const mediaInfo = await Media.getMediaInfoMap();
  const identifiers = buildMediaIdentifierIndex(mediaInfo.results);

  const resolved = new Set<number>();
  for (const publicId of preferMedia) {
    const mediaId = identifiers.get(publicId);
    if (mediaId !== undefined) resolved.add(mediaId);
  }

  return resolved;
}

const EMPTY_PREFERRED_MEDIA: ReadonlySet<number> = new Set<number>();

/** The internal id resolved from the public identifier; not part of the wire shape. */
export type ResolvedMediaFilterItem = t_MediaFilterItem & { mediaId: number };

/** Pass only filters whose media entries have resolved `mediaId`; the wire request carries `mediaPublicId`, and
 * unresolved ids would match nothing silently. */
export type ResolvedSearchFilters<TFilters extends t_SearchFilters = t_SearchFilters> = Omit<TFilters, 'media'> & {
  media?: Omit<NonNullable<TFilters['media']>, 'include' | 'exclude'> & {
    include?: ResolvedMediaFilterItem[];
    exclude?: ResolvedMediaFilterItem[];
  };
};

/** Report an unknown include id: dropping the last entry would turn a narrow request into an unfiltered corpus
 * search. */
function resolveIncludeItems(items: t_MediaFilterItem[], identifiers: Map<string, number>): ResolvedMediaFilterItem[] {
  const resolved: ResolvedMediaFilterItem[] = [];
  const unknown: string[] = [];

  for (const item of items) {
    if (!item) continue;

    const mediaId = identifiers.get(item.mediaPublicId);
    if (mediaId === undefined) {
      unknown.push(item.mediaPublicId);
      continue;
    }
    resolved.push({ ...item, mediaId });
  }

  if (unknown.length > 0) {
    const named = unknown.slice(0, MAX_REPORTED_UNKNOWN_MEDIA).join(', ');
    const rest =
      unknown.length > MAX_REPORTED_UNKNOWN_MEDIA ? ` (and ${unknown.length - MAX_REPORTED_UNKNOWN_MEDIA} more)` : '';
    throw new InvalidRequestError(`Unknown media in filters.media.include: ${named}${rest}`);
  }

  return resolved;
}

/** Excluding a media that does not exist excludes nothing, which is already the answer the
 *  caller asked for, so unresolved entries are dropped instead of rejected. */
function resolveExcludeItems(items: t_MediaFilterItem[], identifiers: Map<string, number>): ResolvedMediaFilterItem[] {
  const resolved: ResolvedMediaFilterItem[] = [];

  for (const item of items) {
    if (!item) continue;

    const mediaId = identifiers.get(item.mediaPublicId);
    if (mediaId !== undefined) resolved.push({ ...item, mediaId });
  }

  return resolved;
}

/** Index both identifiers once per request; public ids are inserted first so they win when values overlap an AniList
 * id. */
function buildMediaIdentifierIndex(mediaMap: MediaInfoMap): Map<string, number> {
  const identifiers = new Map<string, number>();

  for (const [id, info] of mediaMap) {
    identifiers.set(info.publicId, id);
  }

  for (const [id, info] of mediaMap) {
    const anilistId = info.externalIds?.anilist;
    if (anilistId && !identifiers.has(anilistId)) identifiers.set(anilistId, id);
  }

  return identifiers;
}
