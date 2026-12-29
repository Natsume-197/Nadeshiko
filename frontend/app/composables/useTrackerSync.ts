import { computed } from 'vue';
import { TRACKER_FILTER_COOKIE } from '#shared/utils/preferenceCookies';
import { PREFERENCE_COOKIE_OPTIONS } from '~/composables/useCookiePreference';
import { userStore } from '~/stores/auth';
import { handleApiError } from '~/utils/apiError';
import {
  buildTrackerSearchMediaFilters,
  parseTrackerFilterMode,
  type TrackerFilterMode,
  type TrackerProviderId,
  type TrackerSettings,
  type TrackerState,
  trackerTitleStatus,
} from '~/utils/trackerFilter';

// Remembered per browser so the list filter survives reloads and new searches.
const FILTER_STORAGE_KEY = 'nd-tracker-filter';
// Titles shown in full despite the spoiler guard or Plan to Watch hiding, per browser like the filter.
const UNLOCKED_STORAGE_KEY = 'nd-tracker-unlocked';
/** How long a server render waits for the tracker before going on without it, as the title page does. */
const SERVER_TIMEOUT_MS = 1_000;

function readStoredUnlocked(): string[] {
  if (!import.meta.client) return [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(UNLOCKED_STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function storeUnlocked(ids: readonly string[]): void {
  if (!import.meta.client) return;
  try {
    if (ids.length) window.localStorage.setItem(UNLOCKED_STORAGE_KEY, JSON.stringify(ids));
    else window.localStorage.removeItem(UNLOCKED_STORAGE_KEY);
  } catch {
    // Storage blocked: the choice still holds for this page view.
  }
}

/** Tracker events are rare (a few per reader), so they stay well inside the PostHog event budget. */
function captureTrackerEvent(event: string, properties: Record<string, unknown>): void {
  if (!import.meta.client) return;
  usePostHog()?.capture(event, properties);
}

function readStoredFilterMode(): TrackerFilterMode {
  if (!import.meta.client) return 'all';
  try {
    return parseTrackerFilterMode(window.localStorage.getItem(FILTER_STORAGE_KEY));
  } catch {
    return 'all';
  }
}

/** Copies the filter to a cookie: a server render cannot read this browser's storage. Encoded for custom list names. */
function shareFilterModeWithServer(mode: TrackerFilterMode): void {
  const { maxAge, path, sameSite } = PREFERENCE_COOKIE_OPTIONS;
  const [value, age] = mode === 'all' ? ['', 0] : [encodeURIComponent(mode), maxAge];
  // biome-ignore lint/suspicious/noDocumentCookie: runs outside setup, and the Cookie Store API is not in every browser
  document.cookie = `${TRACKER_FILTER_COOKIE}=${value}; path=${path}; max-age=${age}; samesite=${sameSite}`;
}

function parseFilterCookie(raw: string | null | undefined): TrackerFilterMode {
  try {
    return parseTrackerFilterMode(decodeURIComponent(raw ?? ''));
  } catch {
    return 'all';
  }
}

/** Whether the tracker still offers this filter: a custom list needs the membership, and the list to exist. */
function isFilterAvailable(data: TrackerState, mode: TrackerFilterMode): boolean {
  if (!mode.startsWith('custom:')) return true;
  return data.canUsePatronPerks && data.customLists.includes(mode.slice('custom:'.length));
}

function storeFilterMode(mode: TrackerFilterMode): void {
  if (!import.meta.client) return;
  shareFilterModeWithServer(mode);
  try {
    if (mode === 'all') window.localStorage.removeItem(FILTER_STORAGE_KEY);
    else window.localStorage.setItem(FILTER_STORAGE_KEY, mode);
  } catch {
    // Storage blocked: the filter still works for this page view.
  }
}

/**
 * Shared client state for the reader's linked anime tracker (AniList / MAL), catalog coverage, and search filters.
 */
export function useTrackerSync() {
  const user = userStore();
  const requestFetch = import.meta.server ? useRequestFetch() : undefined;
  const state = useState<TrackerState | null>('tracker-sync-state', () => null);
  const loadedForUser = useState<string | null>('tracker-sync-loaded-user', () => null);
  /** The tracker is here and so are the choices kept in this browser, which a server render cannot read. */
  const ready = useState<boolean>('tracker-sync-ready', () => false);
  const loading = useState<boolean>('tracker-sync-loading', () => false);
  const working = useState<boolean>('tracker-sync-working', () => false);
  const filterMode = useState<TrackerFilterMode>('tracker-search-filter', () => 'all');
  const promptDismissed = useState<boolean>('tracker-spoiler-prompt-dismissed', () => false);
  const unlockedIds = useState<string[]>('tracker-unlocked-titles', () => []);
  /** Titles whose next episode is open for practice, for this page view only (never stored). */
  const peekIds = useState<string[]>('tracker-peek-next-titles', () => []);

  const isConnected = computed(() => Boolean(user.isLoggedIn && state.value?.connection));
  const unlockedTitles = computed(() => new Set(unlockedIds.value));

  const searchFilters = computed(() =>
    user.isLoggedIn
      ? buildTrackerSearchMediaFilters(state.value, filterMode.value, unlockedTitles.value, new Set(peekIds.value))
      : buildTrackerSearchMediaFilters(null, 'all'),
  );

  /** Where the tracker stands on one title: status, progress and what it hides. */
  function titleStatus(mediaPublicId: string | null) {
    return user.isLoggedIn ? trackerTitleStatus(state.value, mediaPublicId, unlockedTitles.value) : null;
  }

  /** Puts back the list filter and the unlocked titles this browser remembers. */
  function applyStoredChoices(data: TrackerState): void {
    if (!data.connection) {
      filterMode.value = 'all';
    } else if (filterMode.value === 'all') {
      filterMode.value = readStoredFilterMode();
    }
    unlockedIds.value = data.connection ? readStoredUnlocked() : [];
    // Reset a custom-list filter if the reader's membership lapsed or the list disappeared.
    if (!isFilterAvailable(data, filterMode.value)) setFilterMode('all');
    // Also for the filters chosen before the server could read them.
    if (data.connection) shareFilterModeWithServer(filterMode.value);
    ready.value = true;
  }

  /**
   * The tracker, before a page asks for its sentences: they are then asked for once and arrive already filtered, instead
   * of drawn whole and drawn again without the titles the reader hides. A server render that gets no answer in time goes
   * on without it, and the browser asks after mount. Hydration does nothing: the page has to match what the server sent.
   */
  async function loadBeforeSearch(): Promise<void> {
    if (!user.isLoggedIn) return;
    if (!requestFetch) {
      if (!useNuxtApp().isHydrating) await load();
      return;
    }
    const chosen = parseFilterCookie(useCookie<string | null>(TRACKER_FILTER_COOKIE, PREFERENCE_COOKIE_OPTIONS).value);
    try {
      const data = await requestFetch<TrackerState>('/v1/user/connections/tracker', { timeout: SERVER_TIMEOUT_MS });
      state.value = data;
      loadedForUser.value = String(user.userId ?? 'signed-in');
      filterMode.value = data.connection && isFilterAvailable(data, chosen) ? chosen : 'all';
    } catch {
      state.value = null;
    }
  }

  async function load(force = false): Promise<TrackerState | null> {
    if (!user.isLoggedIn) {
      state.value = null;
      ready.value = false;
      loadedForUser.value = null;
      filterMode.value = 'all';
      return null;
    }

    const userKey = String(user.userId ?? 'signed-in');
    if (!force && loadedForUser.value === userKey && state.value !== null) {
      if (!ready.value) applyStoredChoices(state.value);
      return state.value;
    }

    loading.value = true;
    try {
      const data = await $fetch<TrackerState>('/v1/user/connections/tracker');
      state.value = data;
      loadedForUser.value = userKey;
      applyStoredChoices(data);
      return data;
    } catch (error) {
      handleApiError('trackerConnection.load', error, { toastKey: false });
      return null;
    } finally {
      loading.value = false;
    }
  }

  async function startLink(provider: TrackerProviderId): Promise<void> {
    working.value = true;
    try {
      const { authorizeUrl } = await $fetch<{ authorizeUrl: string }>('/v1/user/connections/tracker', {
        method: 'POST',
        body: { provider },
      });
      window.location.href = authorizeUrl;
    } catch (error) {
      handleApiError('trackerConnection.start', error);
      working.value = false;
    }
  }

  async function completeLink(provider: TrackerProviderId, code: string, sealedState: string): Promise<TrackerState> {
    const data = await $fetch<TrackerState>('/v1/user/connections/tracker/callback', {
      method: 'POST',
      body: { provider, code, state: sealedState },
    });
    state.value = data;
    loadedForUser.value = String(user.userId ?? 'signed-in');
    captureTrackerEvent('tracker_connected', {
      provider,
      list_size: data.coverage?.total ?? 0,
      in_catalog: data.coverage?.inCatalog ?? 0,
      patron: data.canUsePatronPerks,
    });
    return data;
  }

  async function syncNow(): Promise<boolean> {
    working.value = true;
    try {
      const data = await $fetch<TrackerState>('/v1/user/connections/tracker/sync', { method: 'POST' });
      state.value = data;
      return true;
    } catch (error) {
      handleApiError('trackerConnection.sync', error);
      return false;
    } finally {
      working.value = false;
    }
  }

  async function updateSettings(patch: Partial<TrackerSettings>): Promise<boolean> {
    working.value = true;
    try {
      const data = await $fetch<TrackerState>('/v1/user/connections/tracker/settings', {
        method: 'PATCH',
        body: patch,
      });
      state.value = data;
      for (const [setting, enabled] of Object.entries(patch)) {
        captureTrackerEvent('tracker_setting_changed', { setting, enabled });
      }
      return true;
    } catch (error) {
      handleApiError('trackerConnection.settings', error);
      return false;
    } finally {
      working.value = false;
    }
  }

  async function disconnect(): Promise<boolean> {
    working.value = true;
    try {
      await $fetch('/v1/user/connections/tracker', { method: 'DELETE' });
      captureTrackerEvent('tracker_disconnected', { provider: state.value?.connection?.provider ?? null });
      unlockedIds.value = [];
      storeUnlocked([]);
      if (state.value) {
        state.value = {
          ...state.value,
          connection: null,
          coverage: null,
          customLists: [],
          customListCount: 0,
          entries: [],
          missingAnime: [],
        };
      }
      setFilterMode('all');
      return true;
    } catch (error) {
      handleApiError('trackerConnection.unlink', error);
      return false;
    } finally {
      working.value = false;
    }
  }

  function setFilterMode(mode: TrackerFilterMode): void {
    if (mode !== filterMode.value) {
      captureTrackerEvent('tracker_filter_changed', {
        mode: mode.startsWith('custom:') ? 'custom-list' : mode,
      });
    }
    filterMode.value = mode;
    storeFilterMode(mode);
    if (mode !== 'all') promptDismissed.value = false;
  }

  /** Show one title in full (`true`) or put its spoiler guard / Plan to Watch hiding back (`false`). */
  function setTitleUnlocked(mediaPublicId: string, unlock: boolean): void {
    const next = unlock
      ? [...new Set([...unlockedIds.value, mediaPublicId])]
      : unlockedIds.value.filter((id) => id !== mediaPublicId);
    if (next.length === unlockedIds.value.length) return;
    unlockedIds.value = next;
    storeUnlocked(next);
    captureTrackerEvent('tracker_title_unlocked', {
      unlocked: unlock,
      status: state.value?.entries.find((entry) => entry.mediaPublicId === mediaPublicId)?.status ?? null,
    });
  }

  /** Let the spoiler guard through one more episode of a title (`true`), or put it back (`false`). */
  function setNextEpisodePeek(mediaPublicId: string, peek: boolean): void {
    const has = peekIds.value.includes(mediaPublicId);
    if (peek === has) return;
    peekIds.value = peek ? [...peekIds.value, mediaPublicId] : peekIds.value.filter((id) => id !== mediaPublicId);
  }

  function dismissPrompt(): void {
    promptDismissed.value = true;
  }

  return {
    state,
    ready,
    isConnected,
    loading,
    working,
    filterMode,
    promptDismissed,
    searchFilters,
    load,
    loadBeforeSearch,
    startLink,
    completeLink,
    syncNow,
    updateSettings,
    disconnect,
    setFilterMode,
    dismissPrompt,
    titleStatus,
    setTitleUnlocked,
    setNextEpisodePeek,
  };
}
