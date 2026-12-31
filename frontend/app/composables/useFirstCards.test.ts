import { effectScope, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { NOON, reviewSchedule, scene, schedule, settings, studyCard } from '../../test/study-fixtures';
import type { StudyCard, StudyOptions } from '~/utils/study';
import { studyChanged } from '~/utils/studyChanges';

const user = { userId: '7' };
const site = { cardOrigin: '' };
const audio = { preload: vi.fn() };
let leaves: Array<(to: { fullPath: string }) => void>;
vi.stubGlobal('userStore', () => user);
vi.stubGlobal('useI18n', () => ({ locale: ref('es') }));
vi.stubGlobal('useLocalePath', () => (path: string) => `/es${path}`);
vi.stubGlobal('useRuntimeConfig', () => ({ public: site }));
vi.stubGlobal('useCardTemplates', () => ({ templateOf: (id: string) => (id === 'nadeshiko' ? null : id) }));
vi.stubGlobal('useSceneAudio', () => audio);
vi.stubGlobal('onBeforeRouteLeave', (leave: (to: { fullPath: string }) => void) => void leaves.push(leave));

import { takeFirstCards, useFirstCards } from './useFirstCards';

const TODAY = '/es/study/review';
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

/** What each request was for, and what the server says to it. */
let asked: Array<{ url: string; body: Record<string, unknown> }>;
let cards: StudyCard[];
let options: Partial<StudyOptions>;
let isBroken: boolean;
const basis = ref<string | null>(null);
let scope = effectScope();
let page: ReturnType<typeof useFirstCards>;
/** The reader goes to a session, which takes what there is for it. */
function go(address = TODAY) {
  for (const leave of leaves) leave({ fullPath: address });
  return takeFirstCards(user.userId, address);
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOON });
  [asked, leaves, cards] = [[], [], [studyCard('1:たべる:reading')]];
  [options, isBroken] = [{}, false];
  user.userId = '7';
  site.cardOrigin = '';
  audio.preload.mockReset();
  vi.stubGlobal('$fetch', async (url: string, { body }: { body: Record<string, unknown> }) => {
    asked.push({ url: url.replace('/v1/user', ''), body });
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (isBroken) throw new Error('no connection');
    if (url.includes('/anki/')) return { ready: true, cards: [], rules: [], styles: {}, now: Date.now() };
    return { cards, decks: [], settings: settings({ options: options as StudyOptions }), now: Date.now() };
  });
  basis.value = null;
  scope = effectScope();
  page = scope.run(() => useFirstCards(() => basis.value)) as typeof page;
});
afterEach(() => {
  scope.stop();
  vi.useRealTimers();
});

describe('the first cards of a session', () => {
  test('are here before it begins, which takes them once', async () => {
    await settle();
    expect(asked).toEqual([]);
    basis.value = '45 to do';
    await settle(100);
    expect(asked).toMatchObject([
      { url: '/study/session', body: { have: [], limit: 12, reserve: 8, soon: 12, locale: 'es', reader: 7 } },
    ]);
    const first = go();
    expect((await first?.words([]))?.cards.map(({ key }) => key)).toEqual(['1:たべる:reading']);
    expect(await first?.words([])).toBeNull();
    expect(takeFirstCards('7', TODAY)).toBeNull();
    expect(asked).toHaveLength(1);
  });

  test('come with the time that it is when they are taken', async () => {
    basis.value = '45 to do';
    await settle(100);
    await settle(40_000);
    expect((await go()?.words([]))?.now).toBe(Date.now());
  });

  test('can still be on their way', async () => {
    basis.value = '45 to do';
    await settle(40);
    const words = go()?.words([]);
    await settle(60);
    expect((await words)?.now).toBe(Date.now());
    expect(asked).toHaveLength(1);
  });

  test('are others after a change, and none while it is on its way', async () => {
    basis.value = '45 to do';
    await settle(100);
    basis.value = null;
    await settle();
    page.prepare();
    expect([asked.length, go()]).toEqual([1, null]);
    basis.value = '44 to do';
    await settle(100);
    expect([asked.length, go()]).toEqual([2, expect.anything()]);
  });

  test('are of nobody else, nor of another session, nor of a while ago', async () => {
    const begin = async () => {
      page.prepare();
      await settle(100);
    };
    basis.value = '45 to do';
    await settle(100);
    expect(go(`${TODAY}?ahead=20522`)).toBeNull();
    expect(go('/es/study/cards')).toBeNull();
    for (const leave of leaves) leave({ fullPath: TODAY });
    expect(takeFirstCards('8', TODAY)).toBeNull();
    await settle(60_000);
    expect(go()).toBeNull();
    // With the pointer on the button they are asked for again, and then only once.
    await begin();
    await begin();
    expect([asked.length, go()]).toEqual([2, expect.anything()]);
  });

  test('are not the ones from before something that was done in another tab', async () => {
    basis.value = '45 to do';
    await settle(100);
    studyChanged();
    expect(go()).toBeNull();
    page.prepare();
    await settle(100);
    expect([asked.length, go()]).toEqual([2, expect.anything()]);
  });

  test('are left to the session when they could not be had, or it has cards already', async () => {
    isBroken = true;
    basis.value = '45 to do';
    await settle(40);
    const late = go()?.words([]);
    await settle(60);
    expect([await late, go()]).toEqual([null, null]);
    isBroken = false;
    page.prepare();
    await settle(100);
    const first = go();
    expect(await first?.words(['1:たべる:reading'])).toBeNull();
    expect(await first?.words([])).toBeNull();
  });

  test('can be the ones of a deck, with those of their Anki when it has any', async () => {
    site.cardOrigin = 'https://cards.test';
    scope.stop();
    page = effectScope().run(() => useFirstCards(() => basis.value)) as typeof page;
    basis.value = '45 to do';
    await settle(100);
    page.prepare({ id: 1, anki: null });
    page.prepare({ id: 2, anki: 9 });
    await settle(100);
    expect(asked.map(({ url, body }) => [url, body.deck])).toEqual([
      ['/study/session', undefined],
      ['/anki/deck/session', undefined],
      ['/study/session', 1],
      ['/study/session', 2],
      ['/anki/deck/session', 2],
    ]);
    const first = go(`${TODAY}?deck=2`);
    expect([await first?.words([]), await first?.anki?.([])]).toEqual([expect.anything(), expect.anything()]);
    expect(go(`${TODAY}?deck=1`)?.anki).toBeUndefined();
  });
});

describe('the card that comes first', () => {
  const later = studyCard('1:later:reading', { schedule: schedule({ state: 'learning', dueAt: NOON + 60_000 }) });
  const next = studyCard('2:next:reading', { schedule: reviewSchedule({ dueAt: NOON }), scene: scene('next') });
  async function preloaded(changed: Partial<StudyOptions> = {}) {
    cards = [later, next];
    options = changed;
    basis.value = '2 to do';
    await settle(100);
    return audio.preload.mock.calls.at(-1);
  }

  test('has its picture and its sounds here too', async () => {
    expect(await preloaded()).toEqual([[next], { pictures: true, words: expect.any(Boolean), others: [] }]);
  });
  test('has no picture that would not show, nor one that a design of the community asks for by itself', async () => {
    expect(await preloaded({ picture: 'never' })).toMatchObject([[next], { pictures: false }]);
    basis.value = null;
    await settle();
    expect(await preloaded({ template: 'senren' })).toMatchObject([[next], { pictures: false }]);
  });
});
