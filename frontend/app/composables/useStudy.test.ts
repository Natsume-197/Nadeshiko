// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { effectScope, reactive } from 'vue';
import { DEFAULT_SOURCE_OPTIONS } from '@brigadasos/nadeshiko-shared/studyApi';
import { NOON, settings, studyDeck, studySource, summary } from '../../test/study-fixtures';
import { posthog } from '~/utils/posthogClient';
import type { StudyAnswer, StudySettings } from '~/utils/study';
import { hasChangedSince } from '~/utils/studyChanges';
import { StudyOutbox } from '~/utils/studyQueue';
import { useStudy } from './useStudy';

const toasted: string[] = [];
vi.mock('~/utils/apiError', () => ({
  handleApiError: (source: string, _error: unknown, options?: { toastKey?: unknown }) => {
    if (options?.toastKey !== false) toasted.push(source);
  },
  apiErrorStatus: ({ status }: { status: number }) => status,
}));
vi.mock('~/utils/posthogClient', () => ({ posthog: { capture: vi.fn() } }));

const account = reactive({ userId: '7' as string | null, isLoggedIn: true });
vi.stubGlobal('userStore', () => account);

let stored: StudySettings;
/** Answers the server has. */
let arrived: number;
/** Requests waiting for their answer, in order, so a test decides which comes back first. */
let held: Array<() => void> | null;
let fails: (method: string, url: string) => boolean;
/** There are answers to a deck that are not in their Anki yet. */
let waiting: boolean;
const calls: Array<[string, unknown]> = [];

vi.stubGlobal('$fetch', async (url: string, { method = 'GET', body }: { method?: string; body?: never } = {}) => {
  const path = url.replace('/v1/user/study', '');
  if (method !== 'GET') calls.push([`${method} ${path}`, body]);
  if (fails(method, path)) throw Object.assign(new Error('no'), { status: 500 });
  if (method === 'PATCH' && path === '/settings') {
    const change = body as unknown as Partial<StudySettings>;
    stored = { ...stored, ...change, options: { ...stored.options, ...change.options } };
    const answer = { settings: stored };
    await new Promise<void>((resolve) => (held ? held.push(resolve) : resolve()));
    return answer;
  }
  if (method === 'GET') {
    // The numbers are of whoever is signed in, with the answers that have arrived.
    const today = { answers: arrived, words: arrived, seconds: 60 };
    const answer = { settings: stored, summary: summary({ cards: account.userId === '7' ? 4 : 90, today }) };
    await new Promise<void>((resolve) => (held ? held.push(resolve) : resolve()));
    return answer;
  }
  if (path === '/more') {
    const { count } = body as unknown as { count: number };
    stored = { ...stored, options: { ...stored.options, extraNew: { day: 20_522, decks: { 3: count } } } };
    return { settings: stored };
  }
  if (path === '/decks') return { id: 3 };
  if (path === '/history') return { at: 99 };
  if (path === '/decks/3' && method === 'DELETE') {
    if (waiting && !(body as unknown as { lose?: boolean }).lose) throw Object.assign(new Error('no'), { status: 409 });
    return { anki: 'Mining' };
  }
  if (path === '/reviews') arrived += 1;
  return { results: [] };
});

beforeEach(() => {
  localStorage.clear();
  Object.assign(account, { userId: '7', isLoggedIn: true });
  stored = settings();
  arrived = 0;
  held = null;
  fails = () => false;
  waiting = false;
  calls.length = 0;
  toasted.length = 0;
});

test('load brings the settings and today’s summary', async () => {
  const study = useStudy();
  await study.load();
  expect(study.settings.value?.newPerDay).toBe(10);
  expect(study.summary.value?.cards).toBe(4);
  expect([study.loading.value, study.failed.value]).toEqual([false, false]);
});

test('a page that cannot load says so in its place, without a notice on top', async () => {
  fails = () => true;
  const study = useStudy();
  await study.load();
  expect([study.loading.value, study.failed.value]).toEqual([false, true]);
  expect(toasted).toEqual([]);
});

test('what was read before a change is old, and what is read after it is not', async () => {
  vi.useFakeTimers({ now: NOON, toFake: ['Date'] });
  const study = useStudy();
  for (const change of [
    () => study.addSources(3, [{ kind: 'media', media: 'bocchi' }]),
    () => study.setDeckSettings(3, { newPerDay: 5 }),
    () => study.saveSettings({ newPerDay: 5 }),
    () => study.askForMore(10),
  ]) {
    await study.load();
    expect(study.isCurrent()).toBe(true);
    vi.setSystemTime(Date.now() + 1_000);
    const { value: before } = study.readAt;
    await change();
    expect(hasChangedSince(before as number)).toBe(true);
  }
  vi.useRealTimers();
});

test('a page that opens while a setting is on its way asks once the server has it', async () => {
  const [settingsPage, startPage] = [useStudy(), useStudy()];
  held = [];
  const saving = settingsPage.saveSettings({ newPerDay: 25 });
  const loading = startPage.load();
  await new Promise((resolve) => setTimeout(resolve));
  expect(held).toHaveLength(1);
  held?.[0]?.();
  await saving;
  await vi.waitFor(() => expect(held).toHaveLength(2));
  held?.[1]?.();
  await loading;
  expect(startPage.settings.value?.newPerDay).toBe(25);
  expect(startPage.isCurrent()).toBe(true);
});

describe('askForMore', () => {
  test('sends how many, and shows what the server kept of them', async () => {
    const study = useStudy();
    await study.load();
    expect(await study.askForMore(10)).toBe(true);
    expect(calls).toEqual([['POST /more', expect.objectContaining({ count: 10, reader: 7 })]]);
    expect(study.settings.value?.options.extraNew).toEqual({ day: 20_522, decks: { 3: 10 } });
  });

  test('can be of one deck', async () => {
    const study = useStudy();
    await study.load();
    await study.askForMore(10, 3);
    expect(calls).toEqual([['POST /more', expect.objectContaining({ count: 10, deck: 3 })]]);
  });

  test('says so when there was no way to add them', async () => {
    const study = useStudy();
    await study.load();
    fails = (method) => method === 'POST';
    expect(await study.askForMore(10)).toBe(false);
    expect(study.settings.value?.options.extraNew).toBeNull();
    expect(toasted).toEqual(['study:more-words-failed']);
  });
});

describe('saveSettings', () => {
  test('shows the change before the server answers', async () => {
    const study = useStudy();
    await study.load();
    held = [];
    const saving = study.saveSettings({ options: { front: 'sentence' } });
    expect(study.settings.value?.options).toMatchObject({ front: 'sentence', buttons: 2 });
    expect(study.isChanging.value).toBe(true);
    await vi.waitFor(() => expect(held).toHaveLength(1));
    held?.[0]?.();
    expect(await saving).toBe(true);
    expect(study.isChanging.value).toBe(false);
  });

  test('the answer to an older change does not undo a newer one', async () => {
    const study = useStudy();
    await study.load();
    held = [];
    const first = study.saveSettings({ newPerDay: 15 });
    const second = study.saveSettings({ newPerDay: 20 });
    await vi.waitFor(() => expect(held).toHaveLength(1));
    held?.[0]?.();
    await first;
    expect(study.settings.value?.newPerDay).toBe(20);
    // It waits for the older one, so that the server ends with it.
    await vi.waitFor(() => expect(held).toHaveLength(2));
    held?.[1]?.();
    await second;
    expect(study.settings.value?.newPerDay).toBe(20);
  });

  test('a change that was refused goes back to what the server has', async () => {
    const study = useStudy();
    await study.load();
    fails = (method) => method === 'PATCH';
    expect(await study.saveSettings({ newPerDay: 50 })).toBe(false);
    expect(study.settings.value?.newPerDay).toBe(10);
    expect(toasted).toEqual(['study:settings-failed']);
  });

  test('a design counts as chosen once it is saved', async () => {
    const chosen = () => vi.mocked(posthog.capture).mock.calls.filter(([event]) => event === 'study_template_chosen');
    const study = useStudy();
    await study.load();
    fails = (method) => method === 'PATCH';
    await study.saveSettings({ options: { template: 'kiku' } });
    expect(chosen()).toEqual([]);
    fails = () => false;
    await study.saveSettings({ options: { template: 'senren' } });
    await study.saveSettings({ options: { front: 'sentence' } });
    expect(chosen()).toEqual([['study_template_chosen', { template: 'senren' }]]);
  });
});

describe('the decks', () => {
  const N5 = { kind: 'word_set', list: 'jlpt-n5' } as const;

  test('every change is sent and today’s counts are read again', async () => {
    const study = useStudy();
    expect(await study.createDeck({ name: 'Immersion', sources: [N5] })).toBe(3);
    await study.addSources(3, [{ kind: 'media', media: 'bocchi' }]);
    await study.renameDeck(3, 'Shows');
    await study.setSourceActive(8, false);
    await study.setSourceOptions(8, DEFAULT_SOURCE_OPTIONS);
    await study.orderSources(3, [9, 8]);
    await study.removeSource(8);
    await study.restoreSource(8);
    fails = (method) => method === 'POST';
    expect(await study.createDeck({ name: 'Another' })).toBeNull();
    expect(calls.slice(0, 8)).toEqual([
      ['POST /decks', { name: 'Immersion', sources: [N5], reader: 7 }],
      ['POST /decks/3/sources', { sources: [{ kind: 'media', media: 'bocchi' }], reader: 7 }],
      ['PATCH /decks/3', { name: 'Shows' }],
      ['PATCH /sources/8', { active: false }],
      ['PATCH /sources/8', { options: DEFAULT_SOURCE_OPTIONS }],
      ['PUT /decks/3/sources', { ids: [9, 8] }],
      ['DELETE /sources/8', undefined],
      ['POST /sources/8/restore', undefined],
    ]);
    expect(study.summary.value?.cards).toBe(4);
  });

  test('an episode shows at once, and of several presses only the last one that waits is sent', async () => {
    const source = studySource({ id: 8, episodes: { now: 1, first: 1, last: 12, list: null } });
    const study = useStudy();
    study.summary.value = summary({ decks: [studyDeck({ id: 3, sources: [source] })] });
    const shown = () => study.summary.value?.decks[0]?.sources[0];
    const presses = [2, 3, 4].map((episode) => study.setSourceEpisode(3, shown() ?? source, { episode }));
    expect(shown()?.episodes?.now).toBe(4);
    await Promise.all(presses);
    expect(calls.filter(([call]) => call === 'PATCH /sources/8')).toEqual([
      ['PATCH /sources/8', { options: { ...source.options, episode: 4 } }],
    ]);
  });

  test('the history is cleared and brought back with the moment when it was', async () => {
    const study = useStudy();
    expect(await study.forgetHistory()).toBe(99);
    await study.restoreHistory(99);
    expect(calls).toEqual([
      ['DELETE /history', { reader: 7 }],
      ['POST /history/restore', { at: 99, reader: 7 }],
    ]);
    fails = (method) => method === 'DELETE';
    expect(await study.forgetHistory()).toBeNull();
  });

  test('the decks stay where they are let go of while that is saved', async () => {
    const study = useStudy();
    await study.load();
    if (study.summary.value) study.summary.value.decks = [studyDeck({ id: 3 }), studyDeck({ id: 4 })];
    const saved = study.orderDecks([4, 3]);
    expect(study.summary.value?.decks.map(({ id }) => id)).toEqual([4, 3]);
    await saved;
    expect(calls).toContainEqual(['PUT /decks', { ids: [4, 3] }]);
  });

  test('what it decides for itself shows at once, and without a value is the one of the settings again', async () => {
    const study = useStudy();
    await study.load();
    if (study.summary.value)
      study.summary.value.decks = [studyDeck({ id: 3, settings: { newPerDay: 5, slipPause: true } })];
    held = [];
    const saved = study.setDeckSettings(3, { newPerDay: null, order: 'hardest' });
    expect(study.summary.value?.decks[0]?.settings).toEqual({ slipPause: true, order: 'hardest' });
    await vi.waitFor(() => expect(held).toHaveLength(1));
    held?.[0]?.();
    await saved;
    expect(calls).toEqual([['PATCH /decks/3', { settings: { newPerDay: null, order: 'hardest' } }]]);
  });

  test('one that is deleted says what brings it back, or that answers would be lost', async () => {
    const study = useStudy();
    waiting = true;
    expect(await study.deleteDeck(3, { moveTo: 4 })).toBe('waiting');
    expect(await study.deleteDeck(3, { moveTo: 4, lose: true })).toEqual({ anki: 'Mining' });
    await study.restoreDeck(3, 'Mining');
    fails = (method) => method === 'DELETE';
    expect(await study.deleteDeck(3, {})).toBeNull();
    expect(calls.slice(0, 3)).toEqual([
      ['DELETE /decks/3', { moveTo: 4 }],
      ['DELETE /decks/3', { moveTo: 4, lose: true }],
      ['POST /decks/3/restore', { anki: 'Mining' }],
    ]);
    // Only what could not be done says that it was not.
    expect(toasted).toEqual(['study:deck-delete-failed']);
  });

  test('a change that failed says so, and the page still shows what is there', async () => {
    fails = (method) => method === 'DELETE';
    const study = useStudy();
    expect(await study.removeSource(3)).toBe(false);
    expect(toasted).toEqual(['study:source-remove-failed']);
    expect(study.summary.value?.cards).toBe(4);
  });
});

describe('answers that wait on this device', () => {
  const answer: StudyAnswer = {
    clientId: 'a',
    key: '1:x:reading',
    rating: 3,
    reviewedAt: NOON,
    durationMs: 1000,
    segment: null,
  };
  beforeEach(() => new StudyOutbox(7).add(answer));

  test('go before the numbers are asked for, so those have them', async () => {
    const study = useStudy();
    await study.load();
    expect(calls).toEqual([['POST /reviews', { reviews: [answer], reader: 7 }]]);
    expect(study.summary.value?.today.answers).toBe(1);
    expect(study.unsent.value).toBe(0);
  });

  test('the page says how many could not go, and tries again with the next load', async () => {
    fails = (method) => method === 'POST';
    const study = useStudy();
    await study.load();
    expect([study.unsent.value, study.summary.value?.today.answers, study.failed.value]).toEqual([1, 0, false]);
    fails = () => false;
    await study.load();
    expect([study.unsent.value, study.summary.value?.today.answers]).toEqual([0, 1]);
  });

  test('are not sent for anybody else', async () => {
    account.userId = '8';
    await useStudy().load();
    expect(calls).toEqual([]);
    expect(new StudyOutbox(7).size).toBe(1);
  });
});

describe('another account in the same tab', () => {
  test('finds nothing of the last one, even if no study page was open when they left', async () => {
    const page = effectScope();
    await page.run(() => useStudy().load());
    page.stop();
    account.userId = null;
    account.userId = '8';
    const study = useStudy();
    expect([study.settings.value, study.summary.value]).toEqual([null, null]);
    await study.load();
    expect(study.summary.value?.cards).toBe(90);
  });

  test('sees the page empty as soon as the other signs out', async () => {
    const study = useStudy();
    await study.load();
    account.userId = null;
    await vi.waitFor(() => expect([study.settings.value, study.summary.value]).toEqual([null, null]));
  });

  test('is not shown the numbers that were on their way', async () => {
    const study = useStudy();
    held = [];
    const loading = study.load();
    await vi.waitFor(() => expect(held).toHaveLength(1));
    account.userId = '8';
    held?.[0]?.();
    await loading;
    expect([study.summary.value, study.failed.value, study.loading.value]).toEqual([null, false, false]);
  });

  test('the same reader finds their numbers there when they come back to the page', async () => {
    const page = effectScope();
    await page.run(() => useStudy().load());
    page.stop();
    expect(useStudy().summary.value?.cards).toBe(4);
  });
});
