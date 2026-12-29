// @vitest-environment happy-dom
import { beforeEach, afterEach, describe, expect, test, vi } from 'vitest';
import { ref, reactive } from 'vue';
import { NUDGE_AFTER_SUCCESS_MS } from '~/utils/featureNudges';

/**
 * Browser timing on top of the pure rules: wait out the success toast, then raise one panel.
 */
const user = reactive({ isLoggedIn: true });
const capture = vi.fn();
const navigateTo = vi.fn();
const setComprehensionFilter = vi.fn();
const overview = ref<{
  enabled?: boolean;
  frequencyBootstrapRank?: number | null;
  counts?: { known: number; learning: number; new: number; activeWordSets: number };
  access: { unlimited: boolean };
  quota: { used: number; remaining: number; limit: number; resetAtUtc: string } | null;
} | null>(null);
const { raiseNudgePanel, openNudgePanels } = vi.hoisted(() => ({
  raiseNudgePanel: vi.fn(),
  openNudgePanels: { value: 0 },
}));

vi.mock('./useNudgePanel', () => ({
  raiseNudgePanel: (...args: unknown[]) => raiseNudgePanel(...args),
  openNudgePanels,
}));

vi.stubGlobal('userStore', () => user);
const currentRoute = ref({ path: '/tools/vocabulary', fullPath: '/tools/vocabulary' });
vi.stubGlobal('useRouter', () => ({ currentRoute }));
vi.stubGlobal('usePostHog', () => ({ capture }));
vi.stubGlobal('navigateTo', (...args: unknown[]) => navigateTo(...args));
vi.stubGlobal('useLocalePath', () => (path: string) => `/en${path}`);
vi.stubGlobal('useVocabulary', () => ({ overview, setComprehensionFilter }));
vi.stubGlobal('useNuxtApp', () => ({
  $i18n: {
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  },
  runWithContext: (fn: () => void) => fn(),
}));

import { useFeatureNudges } from './useFeatureNudges';

const NOW = new Date('2026-08-31T12:00:00Z');
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148';

function setUserAgent(userAgent: string) {
  Object.defineProperty(window.navigator, 'userAgent', { value: userAgent, configurable: true });
}

const panel = () =>
  raiseNudgePanel.mock.calls.at(-1)?.[0] as
    | { title: string; message: string; onAction: () => void; onDismiss: () => void }
    | undefined;

function exportCard() {
  useFeatureNudges().afterAnkiExport();
  vi.advanceTimersByTime(NUDGE_AFTER_SUCCESS_MS);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  openNudgePanels.value = 0;
  user.isLoggedIn = true;
  localStorage.clear();
  sessionStorage.clear();
  setUserAgent(DESKTOP);
  overview.value = {
    access: { unlimited: false },
    quota: { used: 0, remaining: 10, limit: 10, resetAtUtc: '2026-09-01T00:00:00.000Z' },
  };
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('Contextual discovery', () => {
  beforeEach(() => {
    Object.assign(overview.value!, {
      enabled: true,
      frequencyBootstrapRank: null,
      counts: { known: 0, learning: 0, new: 3, activeWordSets: 0 },
    });
  });
  test.each([null, 0])('unreviewed exports alone offer import, with a level of %s, and dismissing ends it', (rank) => {
    Object.assign(overview.value!, { frequencyBootstrapRank: rank });
    exportCard();
    exportCard();
    exportCard();
    expect(panel()?.title).toBe('featureNudge.importAnki.title');
    panel()?.onDismiss();
    sessionStorage.clear();
    vi.advanceTimersByTime(21 * 86400000);
    exportCard();
    expect(raiseNudgePanel).toHaveBeenCalledTimes(1);
    expect(navigateTo).not.toHaveBeenCalled();
  });
  test('keeps the return route in memory and opens the existing import flow once', () => {
    const state = ref('');
    vi.stubGlobal('useState', () => state);
    currentRoute.value = { path: '/es/search/test', fullPath: '/es/search/test?media=abc' };
    exportCard();
    exportCard();
    exportCard();
    panel()?.onAction();
    expect(state.value).toBe('/es/search/test?media=abc');
    expect(navigateTo).toHaveBeenCalledWith({
      path: '/en/tools/vocabulary',
      query: { tab: 'sources', from: 'anki_export_nudge' },
    });
    currentRoute.value = { path: '/tools/vocabulary', fullPath: '/tools/vocabulary' };
  });
  test('offers Smart Search instead when the reader knows words', () => {
    overview.value!.counts!.known = 300;
    exportCard();
    exportCard();
    exportCard();
    expect(panel()?.title).toBe('featureNudge.smartSearch.title');
    expect(raiseNudgePanel).toHaveBeenCalledTimes(1);
  });
  test('keeps Card Health for existing Smart Search users', () => {
    localStorage.setItem('nd-ss-used', '1');
    exportCard();
    exportCard();
    exportCard();
    expect(panel()?.title).toBe('featureNudge.cardHealth.title');
  });
});

describe('Card Health after an Anki export', () => {
  test('asks on the third successful export, once the success toast has had a moment', () => {
    exportCard();
    exportCard();
    expect(raiseNudgePanel).not.toHaveBeenCalled();

    exportCard();

    expect(panel()?.title).toBe('featureNudge.cardHealth.title');
    expect(capture).toHaveBeenCalledWith('card_health_nudge_shown', { export_count: 3, ask_number: 1 });
  });

  test('does not ask a signed-out reader or a phone', () => {
    user.isLoggedIn = false;
    exportCard();
    exportCard();
    exportCard();
    expect(raiseNudgePanel).not.toHaveBeenCalled();

    user.isLoggedIn = true;
    setUserAgent(PHONE);
    exportCard();
    exportCard();
    exportCard();
    expect(raiseNudgePanel).not.toHaveBeenCalled();
  });

  test('does not ask someone who has already opened Card Health', () => {
    localStorage.setItem('nd-ch-visited', '1');
    exportCard();
    exportCard();
    exportCard();
    expect(raiseNudgePanel).not.toHaveBeenCalled();
  });

  test('the call to action opens Card Health and is not asked again', () => {
    exportCard();
    exportCard();
    exportCard();
    panel()?.onAction();

    expect(capture).toHaveBeenCalledWith('card_health_nudge_clicked', { export_count: 3, ask_number: 1 });
    expect(navigateTo).toHaveBeenCalledWith({
      path: '/en/tools/card-health',
      query: { from: 'anki_export_nudge' },
    });

    raiseNudgePanel.mockClear();
    sessionStorage.clear();
    vi.setSystemTime(new Date(NOW.getTime() + 20 * 24 * 60 * 60 * 1000));
    exportCard();
    expect(raiseNudgePanel).not.toHaveBeenCalled();
  });

  test('Not now ends the campaign', () => {
    exportCard();
    exportCard();
    exportCard();
    panel()?.onDismiss();

    expect(capture).toHaveBeenCalledWith('card_health_nudge_dismissed', { export_count: 3, ask_number: 1 });

    raiseNudgePanel.mockClear();
    sessionStorage.clear();
    vi.setSystemTime(new Date(NOW.getTime() + 20 * 24 * 60 * 60 * 1000));
    exportCard();
    expect(raiseNudgePanel).not.toHaveBeenCalled();
  });

  test('an unanswered show can repeat once, two weeks and a new visit later', () => {
    exportCard();
    exportCard();
    exportCard();
    expect(raiseNudgePanel).toHaveBeenCalledTimes(1);

    sessionStorage.clear();
    vi.setSystemTime(new Date(NOW.getTime() + 15 * 24 * 60 * 60 * 1000));
    exportCard();

    expect(raiseNudgePanel).toHaveBeenCalledTimes(2);
    expect(capture).toHaveBeenLastCalledWith('card_health_nudge_shown', { export_count: 4, ask_number: 2 });
  });

  test('waits while another nudge is open, and only one nudge per tab', () => {
    openNudgePanels.value = 1;
    exportCard();
    exportCard();
    exportCard();
    expect(raiseNudgePanel).not.toHaveBeenCalled();

    openNudgePanels.value = 0;
    exportCard();
    expect(raiseNudgePanel).toHaveBeenCalledTimes(1);

    raiseNudgePanel.mockClear();
    exportCard();
    expect(raiseNudgePanel).not.toHaveBeenCalled();
  });
});

describe('Smart Search after exporting with a vocabulary profile', () => {
  function offerSearch() {
    Object.assign(overview.value!, {
      enabled: true,
      frequencyBootstrapRank: null,
      counts: { known: 12, learning: 0, activeWordSets: 0 },
    });
    exportCard();
    exportCard();
    exportCard();
  }

  test('offers i+1 and quotes the account quota, not a hardcoded 10', () => {
    overview.value = {
      access: { unlimited: false },
      quota: { used: 0, remaining: 12, limit: 12, resetAtUtc: '' },
    };

    offerSearch();

    expect(panel()?.title).toBe('featureNudge.smartSearch.title');
    expect(panel()?.message).toContain('"count":12');
    expect(capture).toHaveBeenCalledWith('smart_search_nudge_shown', { ask_number: 1 });
  });

  test('opens search with i+1 on', () => {
    offerSearch();
    panel()?.onAction();

    expect(setComprehensionFilter).toHaveBeenCalledWith(1, 'exact');
    expect(navigateTo).toHaveBeenCalledWith('/en/search');
    expect(capture).toHaveBeenCalledWith('smart_search_nudge_clicked', { ask_number: 1 });
  });

  test('Not now is recorded and ends it', () => {
    offerSearch();
    panel()?.onDismiss();
    expect(capture).toHaveBeenCalledWith('smart_search_nudge_dismissed', { ask_number: 1 });

    raiseNudgePanel.mockClear();
    sessionStorage.clear();
    vi.setSystemTime(new Date(NOW.getTime() + 20 * 24 * 60 * 60 * 1000));
    offerSearch();
    expect(raiseNudgePanel).not.toHaveBeenCalled();
  });

  test('keeps an active search in place when applying the filter', () => {
    currentRoute.value = { path: '/search/cat', fullPath: '/search/cat?episode=2' };
    offerSearch();
    panel()?.onAction();
    expect(setComprehensionFilter).toHaveBeenCalledWith(1, 'exact');
    expect(navigateTo).not.toHaveBeenCalled();
  });
});
