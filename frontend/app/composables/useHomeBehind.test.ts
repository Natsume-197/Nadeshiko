// @vitest-environment happy-dom
import type { StudyHome } from '@brigadasos/nadeshiko-shared/studyApi';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { defineComponent, reactive, type Ref, ref } from 'vue';
import { deckView } from '../../test/anki-deck-server';
import { NOON, settings, studyDeck, summary, TODAY } from '../../test/study-fixtures';
import { useKnownAnkiDeck } from '~/composables/useAnkiDeck';
import { useHomeBehind } from '~/composables/useHomeBehind';
import { useStudy } from '~/composables/useStudy';
import { useStudyWaiting } from '~/composables/useStudyWaiting';
import { studyApi } from '~/utils/study';
import { sendChange } from '~/utils/studyChanges';

/** What a review leaves for the start page. The server is a double. */

const account = reactive({ userId: '7' });
const states = new Map<string, Ref>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) states.set(key, ref(init()));
  return states.get(key);
});
vi.stubGlobal('userStore', () => account);
vi.stubGlobal('useRuntimeConfig', () => ({ public: { cardOrigin: 'https://cards.test' } }));
vi.stubGlobal('useKnownAnkiDeck', useKnownAnkiDeck);
vi.stubGlobal('useStudyWaiting', useStudyWaiting);

/** How everything is after so many answers, one of them in a deck of their Anki that has three left. */
const homeAfter = (answers: number): StudyHome => ({
  settings: settings(),
  summary: summary({
    since: 20_400,
    cards: 200,
    counts: { ...summary().counts, due: 10 - answers },
    today: { answers, words: answers, seconds: 4 * answers },
    decks: [studyDeck({ today: { fresh: 0, learning: 0, due: 10 - answers, minutes: 1 } })],
  }),
  calendar: { day: TODAY, since: 20_400, streak: 3, days: [[TODAY, answers]], coming: [] },
  anki: {
    decks: [deckView({ counts: { due: 3, learning: 0, fresh: 0, later: 0, done: 1 } })],
    kept: [],
    names: [],
    main: null,
    needsFsrs: false,
  },
});
/** The answers that the server has, and how long it takes to say it. */
let saved: number;
let delay: number;
let isBroken: boolean;
let calls: string[];
vi.stubGlobal('$fetch', async (url: string, { method = 'GET', body }: { method?: string; body?: object } = {}) => {
  calls.push(`${method} ${url.replace('/v1/user/', '')}`);
  if (url.endsWith('/reviews')) saved += 1;
  const home = homeAfter(saved);
  await new Promise((resolve) => setTimeout(resolve, delay));
  if (isBroken) throw new Error('no connection');
  if (method === 'GET') return home;
  return body && 'home' in body ? { results: [], home } : { results: [] };
});

const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const answer = () => studyApi.reviews([], 7);

enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.useFakeTimers({ now: NOON });
  localStorage.clear();
  states.clear();
  account.userId = '7';
  [saved, delay, isBroken, calls] = [0, 300, false, []];
});
afterEach(() => vi.useRealTimers());

function review(isWanted?: () => boolean) {
  const study = useStudy();
  let behind: ReturnType<typeof useHomeBehind> | undefined;
  const page = mount(
    defineComponent({
      setup() {
        behind = useHomeBehind(study, isWanted);
        return () => null;
      },
    }),
  );
  return { page, study, ...(behind as NonNullable<typeof behind>) };
}
/** What the start page and the header have: the cards that are left, in the day and in the deck, what was done, and the
 * three of their Anki too. */
function shown() {
  const { summary: day, calendar } = useStudy();
  const theirs = useKnownAnkiDeck().known.value?.decks[0]?.counts.due;
  const inHeader = states.get('nd-study-waiting')?.value?.due;
  return [day.value?.counts.due, day.value?.decks[0]?.today.due, calendar.value?.days[0]?.[1], theirs, inHeader];
}

test('each answer that is saved brings how the start page is after it', async () => {
  const { isReady, ready } = review();
  void answer();
  expect([isReady(), shown()[0]]).toEqual([false, undefined]);
  await settle(300);
  expect([isReady(), shown()]).toEqual([true, [9, 9, 1, 3, 12]]);
  void answer();
  expect(isReady()).toBe(false);
  await settle(300);
  expect([isReady(), shown()]).toEqual([true, [8, 8, 2, 3, 11]]);
  // Nobody has to be asked.
  expect(await ready()).toMatchObject({ summary: { today: { answers: 2 } }, anki: { decks: [{ id: 5 }] } });
  expect(calls).toEqual(['POST study/reviews', 'POST study/reviews']);
});

test('it is not asked for while nobody wants it, and it is once that page is gone', async () => {
  let isWanted = false;
  const { page, isReady } = review(() => isWanted);
  const isReadyAfterOne = async () => {
    void answer();
    await settle(300);
    return isReady();
  };
  expect(await isReadyAfterOne()).toBe(false);
  isWanted = true;
  expect(await isReadyAfterOne()).toBe(true);
  isWanted = false;
  expect(await isReadyAfterOne()).toBe(false);
  page.unmount();
  expect(await isReadyAfterOne()).toBe(true);
});

test('so does the one that arrives when that page is gone', async () => {
  const { page, isReady } = review();
  void answer();
  page.unmount();
  await settle(300);
  expect([isReady(), shown()]).toEqual([true, [9, 9, 1, 3, 12]]);
});

test('with two that go at once it is asked for, once both are there', async () => {
  const { isReady, ready } = review();
  void answer();
  await settle(100);
  void answer();
  const waited = ready();
  await settle(400);
  expect([calls.length, isReady()]).toEqual([3, false]);
  await settle(300);
  expect(await waited).toMatchObject({ summary: { today: { answers: 2 } } });
  expect([calls, shown()]).toEqual([
    ['POST study/reviews', 'POST study/reviews', 'GET study'],
    [8, 8, 2, 3, 11],
  ]);
});

test('what comes with an answer is old by then if something else was changed after it', async () => {
  const { isReady } = review();
  void answer();
  await settle(100);
  void sendChange('/v1/user/study/settings', { method: 'PATCH' });
  await settle(200);
  expect([isReady(), shown()[0]]).toEqual([false, undefined]);
  await settle(300);
  expect([isReady(), shown()[0]]).toEqual([false, undefined]);
});

test('nobody takes old numbers for the ones of now, whatever keeps the new ones from coming', async () => {
  const { ready } = review();
  void answer();
  await settle(300);
  // Another tab saves something.
  await settle(10);
  localStorage.setItem('nd-study-changed', String(Date.now()));
  isBroken = true;
  const failed = expect(ready()).rejects.toThrow('no connection');
  await settle(300);
  await failed;

  [isBroken, delay] = [false, 9_000];
  void answer();
  const late = expect(ready()).rejects.toThrow();
  await settle(9_000);
  await late;
});

test('the numbers of whoever was here before are not for the one who is now', async () => {
  const { isReady } = review();
  void answer();
  account.userId = '8';
  await settle(300);
  expect([isReady(), shown()[0]]).toEqual([false, undefined]);
});
