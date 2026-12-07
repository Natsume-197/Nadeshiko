import { randomBytes } from 'node:crypto';
import { In, IsNull } from 'typeorm';
import {
  AccessDeniedError,
  InvalidRequestError,
  NotFoundError,
  RateLimitExceededError,
  ValidationFailedError,
} from '@app/errors';
import {
  ACTIVE_REQUEST_STATUSES,
  CategoryType,
  ContentRequest,
  ContentRequestStatus,
  ContentRequestVote,
  ExternalSourceType,
  MediaExternalId,
  TrackerConnection,
  TrackerProviderType,
  UserMediaProgress,
  WatchStatus,
} from '@app/models';
import type { User } from '@app/models/User';
import { type AnimeCrossIdSource, resolveAnimeCrossIds } from '@app/services/requests/anilist';
import { canUseCustomTheme } from '@app/services/themes/customTheme';
import { config } from '@config/config';
import { logger } from '@config/log';
import { decryptSecret, encryptSecret } from '@lib/secretBox';
import { getTrackerProvider, listConfiguredTrackerProviders } from './registry';
import type { TrackerListEntry, TrackerProvider, TrackerTokens } from './types';

const FLOW_TTL_MS = 10 * 60_000;
const TOKEN_EXPIRY_BUFFER_MS = 60_000;
/**
 * Refresh a refreshable token this long before it expires. MAL's refresh token lives about as long as its access
 * token, so waiting for the access token to expire would leave a dead refresh token; a daily or manual sync inside
 * this window rotates both while they still work.
 */
const TOKEN_REFRESH_AHEAD_MS = 7 * 24 * 60 * 60_000;
export const FREE_SYNC_COOLDOWN_MS = 6 * 60 * 60_000;
export const PATRON_SYNC_COOLDOWN_MS = 15 * 60_000;
const MAX_MISSING_ANIME = 50;

const STATE_CONTEXT = { purpose: 'tracker.oauth-state' } as const;
const tokenContext = (kind: 'access' | 'refresh', userId: number, provider: TrackerProviderType) => ({
  purpose: `tracker.${kind}-token`,
  aad: `${userId}:${provider}`,
});

interface PendingTrackerFlow {
  userId: number;
  provider: TrackerProviderType;
  nonce: string;
  expiresAt: number;
  codeVerifier?: string;
}

export interface TrackerSettingsDTO {
  autoSyncEnabled: boolean;
  spoilerGuardEnabled: boolean;
  hidePlanToWatch: boolean;
}

export interface TrackerConnectionDTO {
  provider: TrackerProviderType;
  externalUsername: string | null;
  supportsCustomLists: boolean;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  linkedAt: string;
  settings: TrackerSettingsDTO;
  effectiveSettings: TrackerSettingsDTO;
  nextManualSyncAt: string | null;
  manualCooldownSeconds: number;
}

export interface TrackerCoverageDTO {
  total: number;
  inCatalog: number;
  missing: number;
  byStatus: {
    WATCHING: number;
    COMPLETED: number;
    PAUSED: number;
    DROPPED: number;
    PLANNING: number;
  };
}

export interface TrackerProgressEntryDTO {
  mediaPublicId: string;
  title: string;
  status: WatchStatus;
  progress: number;
  customLists: string[];
}

/** The content request already filed for a missing title, so the card offers a vote instead of a duplicate. */
/** Released requests are not reported: their title is on Nadeshiko, so it is not missing. */
type ReportedRequestStatus = Exclude<ContentRequestStatus, ContentRequestStatus.RELEASED>;

export interface TrackerMissingRequestDTO {
  publicId: string;
  status: ReportedRequestStatus;
  voteCount: number;
  /** The reader already voted (filing a request counts as a vote). */
  voted: boolean;
}

export interface TrackerMissingAnimeDTO {
  externalSource: TrackerProviderType;
  externalId: string;
  title: string;
  status: WatchStatus;
  sourceUrl: string;
  request: TrackerMissingRequestDTO | null;
}

export interface TrackerStateDTO {
  configuredProviders: TrackerProviderType[];
  canUsePatronPerks: boolean;
  connection: TrackerConnectionDTO | null;
  coverage: TrackerCoverageDTO | null;
  customLists: string[];
  customListCount: number;
  entries: TrackerProgressEntryDTO[];
  missingAnime: TrackerMissingAnimeDTO[];
}

export interface TrackerSettingsPatch {
  autoSyncEnabled?: boolean;
  spoilerGuardEnabled?: boolean;
  hidePlanToWatch?: boolean;
}

/** External sources a tracker list entry can carry, for back-linking new media to unmatched progress rows. */
const TRACKER_EXTERNAL_SOURCES: ReadonlySet<ExternalSourceType> = new Set([
  ExternalSourceType.ANILIST,
  ExternalSourceType.MAL,
]);

const STATUS_PRIORITY: Record<WatchStatus, number> = {
  [WatchStatus.WATCHING]: 0,
  [WatchStatus.COMPLETED]: 1,
  [WatchStatus.PLANNING]: 2,
  [WatchStatus.PAUSED]: 3,
  [WatchStatus.DROPPED]: 4,
};

function connectionSecret(): string {
  if (!config.TRACKER_CONNECTION_SECRET) {
    throw new ValidationFailedError({ connection: 'Anime tracker linking is not configured on this server.' });
  }
  return config.TRACKER_CONNECTION_SECRET;
}

function assertProviderConfigured(provider: TrackerProvider): void {
  if (!provider.isConfigured()) {
    throw new ValidationFailedError({
      connection: `${provider.id} linking is not configured on this server.`,
    });
  }
}

export function startTrackerLink(userId: number, providerId: TrackerProviderType) {
  const provider = getTrackerProvider(providerId);
  assertProviderConfigured(provider);

  // PKCE verifier (43-128 unreserved characters). It travels inside the encrypted state, so the server stays
  // stateless and the browser never sees it in clear.
  const codeVerifier = provider.usesPkce ? randomBytes(48).toString('base64url') : undefined;

  const state = encryptSecret(
    JSON.stringify({
      userId,
      provider: provider.id,
      nonce: randomBytes(24).toString('base64url'),
      expiresAt: Date.now() + FLOW_TTL_MS,
      ...(codeVerifier ? { codeVerifier } : {}),
    } satisfies PendingTrackerFlow),
    connectionSecret(),
    STATE_CONTEXT,
  );

  return {
    // MAL supports only the plain PKCE method, where the challenge is the verifier itself.
    authorizeUrl: provider.getAuthUrl(state, codeVerifier),
    state,
  };
}

function openState(state: string): PendingTrackerFlow {
  try {
    const flow = JSON.parse(decryptSecret(state, connectionSecret(), STATE_CONTEXT)) as PendingTrackerFlow;
    if (!flow.userId || !flow.provider || !flow.nonce || flow.expiresAt < Date.now()) {
      throw new Error('expired');
    }
    return flow;
  } catch {
    throw new InvalidRequestError('This tracker link request is invalid or expired. Please start again.');
  }
}

async function resolveAccessToken(connection: TrackerConnection, provider: TrackerProvider): Promise<string> {
  const expiresAt = connection.accessTokenExpiresAt?.getTime() ?? null;
  const now = Date.now();
  const expired = expiresAt !== null && expiresAt <= now + TOKEN_EXPIRY_BUFFER_MS;
  const canRefresh = Boolean(provider.refreshTokens && connection.refreshTokenCiphertext);
  const refreshDue = expiresAt !== null && canRefresh && expiresAt <= now + TOKEN_REFRESH_AHEAD_MS;

  const currentAccessToken = () =>
    decryptSecret(
      connection.accessTokenCiphertext,
      connectionSecret(),
      tokenContext('access', connection.userId, connection.provider),
    );

  if (!expired && !refreshDue) {
    return currentAccessToken();
  }

  if (!provider.refreshTokens || !connection.refreshTokenCiphertext) {
    throw new InvalidRequestError(`Your ${provider.id} authorization expired. Please reconnect.`);
  }

  const refreshToken = decryptSecret(
    connection.refreshTokenCiphertext,
    connectionSecret(),
    tokenContext('refresh', connection.userId, connection.provider),
  );
  let tokens: TrackerTokens;
  try {
    tokens = await provider.refreshTokens(refreshToken);
  } catch (error) {
    // An early refresh that fails still leaves a working access token; only an expired one forces a reconnect.
    if (!expired) {
      logger.warn(
        { err: error, userId: connection.userId, provider: provider.id },
        'Early tracker token refresh failed',
      );
      return currentAccessToken();
    }
    throw error;
  }

  connection.accessTokenCiphertext = encryptSecret(
    tokens.accessToken,
    connectionSecret(),
    tokenContext('access', connection.userId, connection.provider),
  );
  if (tokens.refreshToken) {
    connection.refreshTokenCiphertext = encryptSecret(
      tokens.refreshToken,
      connectionSecret(),
      tokenContext('refresh', connection.userId, connection.provider),
    );
  }
  connection.accessTokenExpiresAt =
    typeof tokens.expiresInSeconds === 'number' && tokens.expiresInSeconds > 0
      ? new Date(Date.now() + tokens.expiresInSeconds * 1000)
      : null;
  await connection.save();
  return tokens.accessToken;
}

async function resolveExternalMediaMap(
  source: TrackerProviderType,
  externalIds: string[],
): Promise<Map<string, number>> {
  if (externalIds.length === 0) return new Map();

  // Only query sources present in MediaExternalId's enum (ANILIST and MAL).
  const enumValues = Object.values(ExternalSourceType) as string[];
  if (!enumValues.includes(source)) return new Map();

  const rows = await MediaExternalId.find({
    where: {
      source: source as unknown as ExternalSourceType,
      externalId: In(externalIds),
    },
    select: { mediaId: true, externalId: true },
  });

  const map = new Map<string, number>();
  for (const row of rows) {
    map.set(row.externalId, row.mediaId);
  }
  return map;
}

/**
 * Resolve `Media.id` for synced entries using both the primary provider id and any cross-provider counterparts
 * returned by the tracker API (e.g. AniList's `idMal`), so titles only tagged under the other provider still match.
 */
async function resolveEntriesMediaMap(
  provider: TrackerProviderType,
  entries: TrackerListEntry[],
): Promise<Map<string, number>> {
  const primaryMap = await resolveExternalMediaMap(
    provider,
    entries.map((entry) => entry.externalId),
  );

  // Group alternate ids by source only for entries that did not already match on the primary id.
  const altBySource = new Map<TrackerProviderType, Set<string>>();
  for (const entry of entries) {
    if (primaryMap.has(entry.externalId) || !entry.alternateIds?.length) continue;
    for (const alt of entry.alternateIds) {
      let set = altBySource.get(alt.source);
      if (!set) {
        set = new Set<string>();
        altBySource.set(alt.source, set);
      }
      set.add(alt.externalId);
    }
  }

  if (altBySource.size === 0) return primaryMap;

  const altMaps = new Map<TrackerProviderType, Map<string, number>>();
  await Promise.all(
    Array.from(altBySource.entries()).map(async ([source, ids]) => {
      altMaps.set(source, await resolveExternalMediaMap(source, [...ids]));
    }),
  );

  for (const entry of entries) {
    if (primaryMap.has(entry.externalId) || !entry.alternateIds?.length) continue;
    for (const alt of entry.alternateIds) {
      const matched = altMaps.get(alt.source)?.get(alt.externalId);
      if (matched !== undefined) {
        primaryMap.set(entry.externalId, matched);
        break;
      }
    }
  }

  return primaryMap;
}

async function persistSyncedEntries(connection: TrackerConnection, entries: TrackerListEntry[]): Promise<void> {
  const mediaByExternalId = await resolveEntriesMediaMap(connection.provider, entries);

  await TrackerConnection.getRepository().manager.transaction(async (manager) => {
    await manager.delete(UserMediaProgress, { userId: connection.userId });

    if (entries.length > 0) {
      const rows = entries.map((entry) =>
        manager.create(UserMediaProgress, {
          userId: connection.userId,
          provider: connection.provider,
          externalSource: entry.externalSource,
          externalId: entry.externalId,
          title: entry.title.slice(0, 255),
          mediaId: mediaByExternalId.get(entry.externalId) ?? null,
          status: entry.status,
          progress: entry.progress,
          customLists: entry.customLists,
        }),
      );
      // Batch inserts so a 1,000+ anime list stays well under Postgres parameter limits.
      await manager.save(UserMediaProgress, rows, { chunk: 250 });
    }

    connection.lastSyncedAt = new Date();
    connection.lastSyncError = null;
    await manager.save(TrackerConnection, connection);
  });
}

export async function syncTrackerConnection(
  connection: TrackerConnection,
  options: { enforceCooldown: boolean; canUsePatronPerks: boolean; now?: number },
): Promise<void> {
  const provider = getTrackerProvider(connection.provider);
  assertProviderConfigured(provider);

  const now = options.now ?? Date.now();
  const cooldownMs = options.canUsePatronPerks ? PATRON_SYNC_COOLDOWN_MS : FREE_SYNC_COOLDOWN_MS;
  if (options.enforceCooldown && connection.lastSyncedAt) {
    const elapsed = now - connection.lastSyncedAt.getTime();
    if (elapsed < cooldownMs) {
      const remainingMinutes = Math.max(1, Math.ceil((cooldownMs - elapsed) / 60_000));
      throw new RateLimitExceededError(
        `Your list was synced recently. Please wait ${remainingMinutes} minute${remainingMinutes === 1 ? '' : 's'} before syncing again.`,
      );
    }
  }

  try {
    const accessToken = await resolveAccessToken(connection, provider);
    const entries = await provider.fetchAnimeList({
      accessToken,
      externalUserId: connection.externalUserId,
    });
    await persistSyncedEntries(connection, entries);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Sync failed';
    connection.lastSyncError = message.slice(0, 500);
    await connection.save();
    throw error;
  }
}

export async function completeTrackerLink(
  user: Pick<User, 'id' | 'role'>,
  providerId: TrackerProviderType,
  code: string,
  state: string,
): Promise<TrackerStateDTO> {
  const provider = getTrackerProvider(providerId);
  assertProviderConfigured(provider);

  const flow = openState(state);
  if (flow.userId !== user.id || flow.provider !== provider.id) {
    throw new InvalidRequestError('This tracker link belongs to another account or provider.');
  }

  const tokens = await provider.exchangeCode(code, flow.codeVerifier);
  const identity = await provider.fetchIdentity(tokens.accessToken);

  const existing = await TrackerConnection.findOneBy({ userId: user.id });
  const connection = existing ?? TrackerConnection.create({ userId: user.id });

  // Switching providers replaces the previous connection and resets stale provider state.
  if (existing && existing.provider !== provider.id) {
    await UserMediaProgress.delete({ userId: user.id });
    connection.lastSyncedAt = null;
  }

  connection.provider = provider.id;
  connection.externalUserId = identity.externalUserId;
  connection.externalUsername = identity.externalUsername;
  connection.accessTokenCiphertext = encryptSecret(
    tokens.accessToken,
    connectionSecret(),
    tokenContext('access', user.id, provider.id),
  );
  connection.refreshTokenCiphertext = tokens.refreshToken
    ? encryptSecret(tokens.refreshToken, connectionSecret(), tokenContext('refresh', user.id, provider.id))
    : null;
  connection.accessTokenExpiresAt =
    typeof tokens.expiresInSeconds === 'number' && tokens.expiresInSeconds > 0
      ? new Date(Date.now() + tokens.expiresInSeconds * 1000)
      : null;
  connection.lastSyncError = null;

  const canUsePatronPerks = await canUseCustomTheme(user);
  if (!existing) {
    // Only pre-enable patron perks when the reader already holds an active membership; free accounts start with
    // them off so the UI matches their actual state.
    connection.autoSyncEnabled = canUsePatronPerks;
    connection.spoilerGuardEnabled = canUsePatronPerks;
    connection.hidePlanToWatch = false;
  }

  await connection.save();

  // Run the initial sync immediately so the reader sees their catalog coverage right after connecting.
  try {
    await syncTrackerConnection(connection, { enforceCooldown: false, canUsePatronPerks });
  } catch (err) {
    // Keep the linked account even if the initial list fetch timed out; lastSyncError explains what happened and
    // the reader can hit Sync Now.
    logger.warn({ err, userId: user.id, provider: provider.id }, 'Initial tracker sync failed after OAuth link');
  }

  return getTrackerState(user);
}

export async function syncTrackerForUser(user: Pick<User, 'id' | 'role'>): Promise<TrackerStateDTO> {
  const connection = await TrackerConnection.findOneBy({ userId: user.id });
  if (!connection) {
    throw new NotFoundError('No anime tracker is linked');
  }
  const canUsePatronPerks = await canUseCustomTheme(user);
  await syncTrackerConnection(connection, { enforceCooldown: true, canUsePatronPerks });
  return getTrackerState(user);
}

export async function updateTrackerSettings(
  user: Pick<User, 'id' | 'role'>,
  patch: TrackerSettingsPatch,
): Promise<TrackerStateDTO> {
  const connection = await TrackerConnection.findOneBy({ userId: user.id });
  if (!connection) {
    throw new NotFoundError('No anime tracker is linked');
  }

  const canUsePatronPerks = await canUseCustomTheme(user);
  const enablingPatronFeature =
    patch.autoSyncEnabled === true || patch.spoilerGuardEnabled === true || patch.hidePlanToWatch === true;

  if (enablingPatronFeature && !canUsePatronPerks) {
    throw new AccessDeniedError(
      'Automatic sync, episode spoiler guard, and Plan to Watch hiding are patron perks. Link an active Patreon membership first.',
    );
  }

  if (patch.autoSyncEnabled !== undefined) connection.autoSyncEnabled = patch.autoSyncEnabled;
  if (patch.spoilerGuardEnabled !== undefined) connection.spoilerGuardEnabled = patch.spoilerGuardEnabled;
  if (patch.hidePlanToWatch !== undefined) connection.hidePlanToWatch = patch.hidePlanToWatch;

  await connection.save();
  return getTrackerState(user);
}

export async function unlinkTracker(userId: number): Promise<boolean> {
  const deleted = await TrackerConnection.getRepository().manager.transaction(async (manager) => {
    await manager.delete(UserMediaProgress, { userId });
    const result = await manager.delete(TrackerConnection, { userId });
    return Boolean(result.affected);
  });
  return deleted;
}

export async function getTrackerState(user: Pick<User, 'id' | 'role'>): Promise<TrackerStateDTO> {
  const [connection, canUsePatronPerks] = await Promise.all([
    TrackerConnection.findOneBy({ userId: user.id }),
    canUseCustomTheme(user),
  ]);

  const configuredProviders = listConfiguredTrackerProviders();

  if (!connection) {
    return {
      configuredProviders,
      canUsePatronPerks,
      connection: null,
      coverage: null,
      customLists: [],
      customListCount: 0,
      entries: [],
      missingAnime: [],
    };
  }

  const provider = getTrackerProvider(connection.provider);
  const rows = await UserMediaProgress.find({
    where: { userId: user.id, provider: connection.provider },
    relations: { media: true },
  });

  const byStatus: TrackerCoverageDTO['byStatus'] = {
    WATCHING: 0,
    COMPLETED: 0,
    PAUSED: 0,
    DROPPED: 0,
    PLANNING: 0,
  };

  const allCustomLists = new Set<string>();
  const matchedEntries: TrackerProgressEntryDTO[] = [];
  const rawUnmatchedRows: UserMediaProgress[] = [];

  for (const row of rows) {
    byStatus[row.status] += 1;
    for (const listName of row.customLists ?? []) {
      if (listName) allCustomLists.add(listName);
    }

    if (row.media?.publicId) {
      matchedEntries.push({
        mediaPublicId: row.media.publicId,
        title: row.media.nameRomaji || row.media.nameEn || row.title,
        status: row.status,
        progress: row.progress,
        customLists: canUsePatronPerks ? (row.customLists ?? []) : [],
      });
    } else {
      rawUnmatchedRows.push(row);
    }
  }

  // Re-check previously unmatched rows against the live catalog so titles added since the last sync no longer appear
  // in `missingAnime` (where clicking Request would 400).
  const unmatchedRows: UserMediaProgress[] = [];
  if (rawUnmatchedRows.length > 0) {
    const enumValues = Object.values(ExternalSourceType) as string[];
    const liveMatches = enumValues.includes(connection.provider)
      ? await MediaExternalId.find({
          where: {
            source: connection.provider as unknown as ExternalSourceType,
            externalId: In(rawUnmatchedRows.map((row) => row.externalId)),
          },
          relations: { media: true },
        })
      : [];
    const liveMediaByExternalId = new Map(
      liveMatches.filter((m) => Boolean(m.media?.publicId)).map((m) => [m.externalId, m.media!]),
    );

    const backfillUpdates: Array<{ id: number; mediaId: number }> = [];
    for (const row of rawUnmatchedRows) {
      const liveMedia = liveMediaByExternalId.get(row.externalId);
      if (liveMedia?.publicId) {
        matchedEntries.push({
          mediaPublicId: liveMedia.publicId,
          title: liveMedia.nameRomaji || liveMedia.nameEn || row.title,
          status: row.status,
          progress: row.progress,
          customLists: canUsePatronPerks ? (row.customLists ?? []) : [],
        });
        backfillUpdates.push({ id: row.id, mediaId: liveMedia.id });
      } else {
        unmatchedRows.push(row);
      }
    }

    if (backfillUpdates.length > 0) {
      await Promise.all(backfillUpdates.map(({ id, mediaId }) => UserMediaProgress.update({ id }, { mediaId }))).catch(
        (err) => {
          logger.warn({ err, userId: user.id }, 'Failed to backfill live tracker media matches');
        },
      );
    }
  }

  matchedEntries.sort(
    (a, b) => STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status] || a.title.localeCompare(b.title),
  );

  unmatchedRows.sort((a, b) => STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status] || a.title.localeCompare(b.title));

  const missingRows = unmatchedRows
    .filter(
      (row) =>
        row.status === WatchStatus.WATCHING ||
        row.status === WatchStatus.COMPLETED ||
        row.status === WatchStatus.PLANNING,
    )
    .slice(0, MAX_MISSING_ANIME);
  const requestsByExternalId = await findMissingAnimeRequests(user.id, missingRows);

  const missingAnime: TrackerMissingAnimeDTO[] = missingRows.map((row) => ({
    externalSource: row.provider,
    externalId: row.externalId,
    title: row.title,
    status: row.status,
    sourceUrl: provider.externalUrl(row.externalId),
    request: requestsByExternalId.get(`${row.externalSource}:${row.externalId}`) ?? null,
  }));

  const cooldownMs = canUsePatronPerks ? PATRON_SYNC_COOLDOWN_MS : FREE_SYNC_COOLDOWN_MS;
  const nextManualSyncMs = connection.lastSyncedAt ? connection.lastSyncedAt.getTime() + cooldownMs : null;
  const nextManualSyncAt =
    nextManualSyncMs && nextManualSyncMs > Date.now() ? new Date(nextManualSyncMs).toISOString() : null;

  const settings: TrackerSettingsDTO = {
    autoSyncEnabled: connection.autoSyncEnabled,
    spoilerGuardEnabled: connection.spoilerGuardEnabled,
    hidePlanToWatch: connection.hidePlanToWatch,
  };

  // Lapsed patrons keep their stored toggles intact so renewal restores them, but effective settings clamp off.
  const effectiveSettings: TrackerSettingsDTO = canUsePatronPerks
    ? settings
    : {
        autoSyncEnabled: false,
        spoilerGuardEnabled: false,
        hidePlanToWatch: false,
      };

  const sortedCustomLists = [...allCustomLists].sort((a, b) => a.localeCompare(b));

  return {
    configuredProviders,
    canUsePatronPerks,
    connection: {
      provider: connection.provider,
      externalUsername: connection.externalUsername ?? null,
      supportsCustomLists: provider.supportsCustomLists,
      lastSyncedAt: connection.lastSyncedAt ? connection.lastSyncedAt.toISOString() : null,
      lastSyncError: connection.lastSyncError ?? null,
      linkedAt: connection.createdAt.toISOString(),
      settings,
      effectiveSettings,
      nextManualSyncAt,
      manualCooldownSeconds: Math.round(cooldownMs / 1000),
    },
    coverage: {
      total: rows.length,
      inCatalog: matchedEntries.length,
      missing: unmatchedRows.length,
      byStatus,
    },
    customLists: canUsePatronPerks && provider.supportsCustomLists ? sortedCustomLists : [],
    customListCount: provider.supportsCustomLists ? sortedCustomLists.length : 0,
    entries: matchedEntries,
    missingAnime,
  };
}

/**
 * Link newly ingested media back to any reader's previously unmatched `UserMediaProgress` rows.
 * Never throws: ingest must succeed even if progress back-linking hits a transient DB issue.
 */
export async function linkProgressForMedia(mediaId: number): Promise<number> {
  try {
    const externalIds = await MediaExternalId.find({
      where: { mediaId },
      select: { source: true, externalId: true },
    });
    if (externalIds.length === 0) return 0;

    let updated = 0;
    for (const ext of externalIds) {
      if (!TRACKER_EXTERNAL_SOURCES.has(ext.source)) continue;
      const result = await UserMediaProgress.update(
        {
          externalSource: ext.source,
          externalId: ext.externalId,
          mediaId: IsNull(),
        },
        { mediaId },
      );
      updated += result.affected ?? 0;
    }
    return updated;
  } catch (err) {
    logger.warn({ err, mediaId }, 'Could not back-link tracker progress for newly created media');
    return 0;
  }
}

/** Statuses a missing title's request is reported in: still waiting, or declined (so it is not asked for again). */
const REPORTED_REQUEST_STATUSES: readonly ReportedRequestStatus[] = [
  ...(ACTIVE_REQUEST_STATUSES as readonly ReportedRequestStatus[]),
  ContentRequestStatus.DECLINED,
];

const COUNTERPART_SOURCE: Partial<Record<string, AnimeCrossIdSource>> = {
  [ExternalSourceType.ANILIST]: ExternalSourceType.MAL,
  [ExternalSourceType.MAL]: ExternalSourceType.ANILIST,
};

function preferRequest(current: ContentRequest | undefined, candidate: ContentRequest): ContentRequest {
  if (!current) return candidate;
  if (current.status !== ContentRequestStatus.DECLINED) return current;
  if (candidate.status === ContentRequestStatus.DECLINED) return current;
  return candidate;
}

/**
 * The content requests already filed for the reader's missing titles, keyed `<source>:<id>`, with whether the reader
 * voted on each. Matches same-source ids directly first, then resolves AniList <-> MAL counterparts for any remaining
 * titles so a request filed with a MAL link shows as votable for an AniList user (and vice versa).
 * An active request wins over a declined one for the same title.
 */
async function findMissingAnimeRequests(
  userId: number,
  rows: ReadonlyArray<Pick<UserMediaProgress, 'externalSource' | 'externalId'>>,
): Promise<Map<string, TrackerMissingRequestDTO>> {
  const result = new Map<string, TrackerMissingRequestDTO>();
  if (rows.length === 0) return result;

  const directRequests = await ContentRequest.find({
    where: rows.map((row) => ({
      externalSource: row.externalSource as ExternalSourceType,
      externalId: row.externalId,
      status: In([...REPORTED_REQUEST_STATUSES]),
    })),
    order: { id: 'DESC' },
  });

  const matchedByRowKey = new Map<string, ContentRequest>();
  for (const request of directRequests) {
    const key = `${request.externalSource}:${request.externalId}`;
    matchedByRowKey.set(key, preferRequest(matchedByRowKey.get(key), request));
  }

  // Group rows still missing an active request by their tracker source, then resolve counterpart-source requests
  // (e.g. MAL requests for an AniList user). Resolving the shared global set of anime requests keeps cache hit rates
  // high across readers instead of querying every reader's personal missing list.
  const unmatchedIdsBySource = new Map<string, Set<string>>();
  for (const row of rows) {
    const key = `${row.externalSource}:${row.externalId}`;
    const current = matchedByRowKey.get(key);
    if (current && current.status !== ContentRequestStatus.DECLINED) continue;
    let ids = unmatchedIdsBySource.get(row.externalSource);
    if (!ids) {
      ids = new Set();
      unmatchedIdsBySource.set(row.externalSource, ids);
    }
    ids.add(row.externalId);
  }

  for (const [rowSource, rowIds] of unmatchedIdsBySource) {
    const counterpartSource = COUNTERPART_SOURCE[rowSource];
    if (!counterpartSource) continue;

    const counterpartRequests = await ContentRequest.find({
      where: {
        category: CategoryType.ANIME,
        externalSource: counterpartSource,
        status: In([...REPORTED_REQUEST_STATUSES]),
      },
      order: { id: 'DESC' },
    });
    if (counterpartRequests.length === 0) continue;

    const counterpartIds = counterpartRequests
      .map((request) => request.externalId)
      .filter((id): id is string => Boolean(id));
    const resolvedToRowSource = await resolveAnimeCrossIds(counterpartSource, counterpartIds);

    for (const request of counterpartRequests) {
      if (!request.externalId) continue;
      const mappedRowId = resolvedToRowSource.get(request.externalId);
      if (!mappedRowId || !rowIds.has(mappedRowId)) continue;
      const key = `${rowSource}:${mappedRowId}`;
      matchedByRowKey.set(key, preferRequest(matchedByRowKey.get(key), request));
    }
  }

  if (matchedByRowKey.size === 0) return result;

  const uniqueRequestIds = [...new Set([...matchedByRowKey.values()].map((request) => request.id))];
  const votes = await ContentRequestVote.find({
    where: { userId, requestId: In(uniqueRequestIds) },
  });
  const votedIds = new Set(votes.map((vote) => vote.requestId));

  for (const [key, request] of matchedByRowKey) {
    result.set(key, {
      publicId: request.publicId,
      status: request.status as ReportedRequestStatus,
      voteCount: request.voteCount,
      voted: votedIds.has(request.id),
    });
  }
  return result;
}
