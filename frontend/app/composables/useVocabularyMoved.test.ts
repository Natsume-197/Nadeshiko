import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ref, type Ref } from 'vue';

const account = { isLoggedIn: true, userId: '7' as string | null };
const overview = ref<unknown>(null);
const states = new Map<string, Ref<unknown>>();
const fetchOverview = vi.fn();
vi.stubGlobal('userStore', () => account);
vi.stubGlobal('useVocabulary', () => ({ overview }));
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) states.set(key, ref(init()));
  return states.get(key);
});
vi.stubGlobal('$fetch', fetchOverview);

import { useVocabularyMoved } from './useVocabularyMoved';

const profile = (known: number) => ({ counts: { known, learning: 0, ignored: 0 }, frequencyBootstrapRank: null });

/** A later page: the browser's storage is all that is left of the last one. */
async function nextVisit() {
  states.clear();
  const notice = useVocabularyMoved();
  await notice.check();
  return notice;
}

beforeEach(() => {
  states.clear();
  localStorage.clear();
  overview.value = null;
  fetchOverview.mockReset();
  account.isLoggedIn = true;
  account.userId = '7';
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the notice that Vocabulary moved', () => {
  test('is for whoever had a vocabulary, and it is asked once', async () => {
    fetchOverview.mockResolvedValue(profile(12));
    const notice = useVocabularyMoved();
    expect(notice.shown.value).toBe(false);
    await notice.check();
    expect(notice.shown.value).toBe(true);
    expect(fetchOverview).toHaveBeenCalledWith('/v1/user/vocabulary');
    expect((await nextVisit()).shown.value).toBe(true);
    expect(fetchOverview).toHaveBeenCalledTimes(1);
  });

  test('not for whoever had nothing there, and the browser remembers that too', async () => {
    fetchOverview.mockResolvedValue(profile(0));
    await useVocabularyMoved().check();
    expect((await nextVisit()).shown.value).toBe(false);
    expect(fetchOverview).toHaveBeenCalledTimes(1);
  });

  test('a level counts as having one', async () => {
    fetchOverview.mockResolvedValue({ ...profile(0), frequencyBootstrapRank: 5000 });
    expect((await nextVisit()).shown.value).toBe(true);
  });

  test('uses the overview that the page already has', async () => {
    overview.value = profile(3);
    expect((await nextVisit()).shown.value).toBe(true);
    expect(fetchOverview).not.toHaveBeenCalled();
  });

  test('closed, it stays closed', async () => {
    fetchOverview.mockResolvedValue(profile(12));
    const notice = useVocabularyMoved();
    await notice.check();
    notice.close();
    expect(notice.shown.value).toBe(false);
    expect((await nextVisit()).shown.value).toBe(false);
  });

  test('goes away six weeks after the first visit', async () => {
    vi.useFakeTimers({ now: new Date('2027-01-01T10:00:00Z') });
    fetchOverview.mockResolvedValue(profile(12));
    await useVocabularyMoved().check();
    vi.setSystemTime(new Date('2027-02-11T09:00:00Z'));
    expect((await nextVisit()).shown.value).toBe(true);
    vi.setSystemTime(new Date('2027-02-12T11:00:00Z'));
    expect((await nextVisit()).shown.value).toBe(false);
  });

  test('is each reader’s own', async () => {
    fetchOverview.mockResolvedValue(profile(12));
    await useVocabularyMoved().check();
    useVocabularyMoved().close();
    account.userId = '8';
    expect((await nextVisit()).shown.value).toBe(true);
    expect(fetchOverview).toHaveBeenCalledTimes(2);
  });

  test('nobody signed in, nothing asked; a failed question is asked again later', async () => {
    account.isLoggedIn = false;
    account.userId = null;
    await useVocabularyMoved().check();
    expect(fetchOverview).not.toHaveBeenCalled();

    account.isLoggedIn = true;
    account.userId = '7';
    fetchOverview.mockRejectedValueOnce(new Error('offline'));
    expect((await nextVisit()).shown.value).toBe(false);
    fetchOverview.mockResolvedValue(profile(12));
    expect((await nextVisit()).shown.value).toBe(true);
  });
});
