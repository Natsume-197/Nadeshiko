// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { userStore } from '~/stores/auth';
import { useTrackerSync } from './useTrackerSync';

vi.mock('~/utils/apiError', () => ({ handleApiError: vi.fn() }));

const fetchMock = vi.fn();
vi.stubGlobal('$fetch', fetchMock);
const nuxtApp = { isHydrating: false };
vi.stubGlobal('useNuxtApp', () => nuxtApp);
vi.stubGlobal('usePostHog', () => ({ capture: vi.fn() }));

const answer = {
  connection: { provider: 'anilist', effectiveSettings: { spoilerGuardEnabled: true, hidePlanToWatch: true } },
  canUsePatronPerks: false,
  customLists: [],
  entries: [
    { mediaPublicId: 'planned', status: 'PLANNING', progress: 0, title: 'Planned', customLists: [] },
    { mediaPublicId: 'finished', status: 'COMPLETED', progress: 12, title: 'Finished', customLists: [] },
  ],
};

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(answer);
  nuxtApp.isHydrating = false;
  localStorage.clear();
  // biome-ignore lint/suspicious/noDocumentCookie: clears what the composable writes the same way
  document.cookie = 'nd_tracker_filter=; path=/; max-age=0';
  useState('tracker-sync-state').value = null;
  useState('tracker-sync-loaded-user').value = null;
  useState('tracker-sync-ready').value = false;
  useState('tracker-search-filter').value = 'all';
  useState('tracker-unlocked-titles').value = [];
  Object.assign(userStore(), { isLoggedIn: true, userId: 7 });
});

describe('the tracker before a search', () => {
  test('is here, with the filter this browser remembers, by the time the page asks for its sentences', async () => {
    localStorage.setItem('nd-tracker-filter', 'my-anime');
    const { loadBeforeSearch, searchFilters, ready } = useTrackerSync();
    await loadBeforeSearch();

    expect(ready.value).toBe(true);
    expect(searchFilters.value.exclude).toEqual([{ mediaPublicId: 'planned' }]);
    expect(searchFilters.value.include).toEqual([{ mediaPublicId: 'finished' }]);
  });

  test('waits for mount while hydrating, so the page matches what the server sent', async () => {
    nuxtApp.isHydrating = true;
    await useTrackerSync().loadBeforeSearch();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('is not asked for signed out', async () => {
    userStore().isLoggedIn = false;
    await useTrackerSync().loadBeforeSearch();

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

test('a tracker the server already sent is not asked for again, and takes the choices kept in this browser', async () => {
  localStorage.setItem('nd-tracker-unlocked', JSON.stringify(['planned']));
  useState('tracker-sync-state').value = answer;
  useState('tracker-sync-loaded-user').value = '7';
  const { load, searchFilters, ready } = useTrackerSync();
  expect(searchFilters.value.exclude).toEqual([{ mediaPublicId: 'planned' }]);

  await load();

  expect(fetchMock).not.toHaveBeenCalled();
  expect(ready.value).toBe(true);
  expect(searchFilters.value.exclude).toEqual([]);
});

test('the list filter is copied to a cookie for the server, and taken back with it', () => {
  const { setFilterMode } = useTrackerSync();

  setFilterMode('custom:Verano; 夏');
  expect(document.cookie).toBe(`nd_tracker_filter=${encodeURIComponent('custom:Verano; 夏')}`);

  setFilterMode('all');
  expect(document.cookie).not.toMatch(/nd_tracker_filter=./);
});

test('a filter chosen before the cookie existed gets one the next time the tracker loads', async () => {
  localStorage.setItem('nd-tracker-filter', 'my-anime');
  await useTrackerSync().load();

  expect(document.cookie).toBe('nd_tracker_filter=my-anime');
});
