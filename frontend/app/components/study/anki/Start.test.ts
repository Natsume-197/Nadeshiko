// @vitest-environment happy-dom
import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { reactive, type Ref, ref } from 'vue';
import { ankiAddonServer, ankiLink } from '../../../../test/anki-addon-server';
import { ankiDeckServer, deckCard, deckView, deckWith } from '../../../../test/anki-deck-server';
import { fetchFrom } from '../../../../test/fetch-from';
import { NOON, studyDeck, summary } from '../../../../test/study-fixtures';
import { studyI18n } from '../../../../test/study-i18n';
import { useAnkiAddon } from '~/composables/useAnkiAddon';
import { useAnkiDeck, useKnownAnkiDeck } from '~/composables/useAnkiDeck';
import { useAnkiDeckNews } from '~/composables/useAnkiDeckNews';
import { useAnkiOffers } from '~/composables/useAnkiOffers';
import { useComingBack } from '~/composables/useComingBack';
import { useKeptShares } from '~/composables/useKeepDeck';

vi.mock('~/utils/posthogClient', () => ({ posthog: { capture: vi.fn() } }));
vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: vi.fn(),
}));
const states = new Map<string, Ref>();
vi.stubGlobal('userStore', () => reactive({ userId: '7', isLoggedIn: true }));
vi.stubGlobal('useNadeshikoSdk', () => ({}));
vi.stubGlobal('useRuntimeConfig', () => ({ public: { ankiAddon: '123', cardOrigin: 'https://cards.test' } }));
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) states.set(key, ref(init()));
  return states.get(key);
});
vi.stubGlobal('useAnkiAddon', useAnkiAddon);
vi.stubGlobal('useComingBack', useComingBack);
vi.stubGlobal('useAnkiDeck', useAnkiDeck);
vi.stubGlobal('useKnownAnkiDeck', useKnownAnkiDeck);
vi.stubGlobal('useAnkiDeckNews', useAnkiDeckNews);
vi.stubGlobal('useKeptShares', useKeptShares);
vi.stubGlobal('useAnkiOffers', useAnkiOffers);
/** Its cards go in a deck of here. */
vi.stubGlobal('useStudy', () => ({
  summary: ref(summary({ decks: [studyDeck({ id: deckWith(5), anki: 5 })] })),
  load: async () => {},
}));
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({ formatNumber: String, formatRelativeTime: () => '' }));
vi.stubGlobal('useLocalePath', () => (path: string) => `/es${path}`);

import Bring from './Bring.vue';
import Start from './Start.vue';

const t = (key: string, values: Record<string, unknown> = {}, count = 1) =>
  studyI18n.t(`ankiDeck.${key}`, values, count);
const MINING = 'Mining::日本語';

let server: ReturnType<typeof ankiDeckServer>;
let page: VueWrapper;
const at = <E extends Element>(name: string) => page.find<E>(`[data-testid="anki-deck-${name}"]`);
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const offered = () => at('names').findAll('button');
const names = () => offered().map((one) => one.get('b').text());
const bring = async (name: string) => {
  await offered()
    .find((one) => one.get('b').text() === name)
    ?.trigger('click');
  await settle();
};
/** They have read here how to connect their Anki, to review its decks. */
const readHow = (ago = 60_000) => localStorage.setItem('nd-anki-how', String(NOON - ago));
async function show(links = [ankiLink()]) {
  vi.stubGlobal('$fetch', fetchFrom(server, ankiAddonServer(links)));
  page = mount(Start, {
    attachTo: document.body,
    global: {
      components: { StudyAnkiBring: Bring },
      stubs: {
        StudyAnkiSteps: true,
        UiBaseIcon: true,
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
      },
    },
  });
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOON);
  vi.clearAllMocks();
  localStorage.clear();
  states.clear();
  server = ankiDeckServer();
});
afterEach(() => {
  page.unmount();
  vi.useRealTimers();
});

test('after connecting it to review, the deck they review most comes by itself, and they begin', async () => {
  readHow();
  server.names = [];
  // Their Anki has not heard the yes yet.
  await show([]);
  expect(page.text()).toContain(t('start.reading'));
  expect(at('other').attributes('href')).toBe('/es/tools/anki');
  expect(at('other').text()).toBe(t('start.notNow'));

  Object.assign(server, { names: ['Default', MINING, 'Core'], main: MINING });
  await settle(2_000);
  expect(server.seen.filter(({ method }) => method === 'PUT')).toEqual([
    { method: 'PUT', path: '', body: { name: MINING, reader: 7 } },
  ]);
  expect(page.text()).toContain(t('start.preparing', { deck: 'Mining › 日本語' }));
  expect(document.activeElement).toBe(at('start-here').element);

  server.deck = deckView();
  server.cards = [deckCard(1), deckCard(2)];
  await settle(2_000);
  expect(at('start-today').text()).toBe(t('start.today', { count: 2 }, 2));
  expect(at('begin').attributes('href')).toBe(`/es/study/review?deck=${deckWith(5)}`);
  expect(at('other').attributes('href')).toBe('/es/study/settings#anki');
  expect(page.text()).toContain(t('start.after'));
  // Nothing more is asked once it is there.
  const asked = server.seen.length;
  await settle(60_000);
  expect(server.seen).toHaveLength(asked);
});

test('they are asked before FSRS is turned on, which goes for all their decks, and it is one press', async () => {
  readHow();
  Object.assign(server, { main: MINING, needsFsrs: true });
  await show();
  expect(server.deck).toBeNull();
  expect(at('ask').text()).toBe(t('blocked.fsrs'));
  await at('fsrs').trigger('click');
  await settle();
  expect(server.deck).toMatchObject({ name: MINING, status: 'asked' });
});

test.each([
  ['for their notes, and not to review', undefined],
  ['long after they read how', 2 * 86_400_000],
])('whoever connects it %s says which deck comes, if any', async (_, ago) => {
  if (ago) readHow(ago);
  Object.assign(server, { main: 'Core', needsFsrs: true });
  await show();
  expect(server.deck).toBeNull();
  expect(at('yes-to').text()).toBe(t('writes') + t('turnsOnFsrs'));
  // The one they review most is the first, and says so.
  expect(names()).toEqual(['Core', 'Default', 'Mining › 日本語']);
  expect(offered()[0]?.text()).toContain(t('most'));
  await bring('Mining › 日本語');
  expect(server.deck).toMatchObject({ name: MINING, status: 'asked' });
});

test('one that they review most and could not come does not try again: they pick', async () => {
  readHow();
  server.main = MINING;
  server.fails = (method) => (method === 'PUT' ? 500 : undefined);
  await show();
  expect(names()[0]).toBe('Mining › 日本語');
  await settle(10_000);
  expect(server.seen.filter(({ method }) => method === 'PUT')).toHaveLength(1);
});

test('while nothing goes into Anki, it does not say that their answers will in a few minutes', async () => {
  server.deck = deckView({ onHold: true });
  server.cards = [deckCard(1)];
  await show();
  expect(at('start-hold').text()).toBe(`${t('hold.title')} ${t('hold.about')}`);
  expect(page.text()).not.toContain(t('start.after'));
  expect(at('begin').exists()).toBe(true);
});

test('a deck that they have just made in Anki is there when they come back', async () => {
  await show();
  server.names = [...server.names, 'New'];
  const seen = vi.spyOn(document, 'visibilityState', 'get');
  for (const state of ['hidden', 'visible'] as const) {
    seen.mockReturnValue(state);
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
  }
  await bring('New');
  expect(server.deck).toMatchObject({ name: 'New', status: 'asked' });
});

test('a deck with nothing for today leads to the rest of what there is to review', async () => {
  server.deck = deckView();
  await show();
  expect(at('start-today').text()).toBe(studyI18n.t('study.end.nothing'));
  expect(at('begin').attributes('href')).toBe('/es/study');
});

test.each([
  ['filtered', ['Default', 'Core']],
  ['fsrs', ['Default', 'Mining › 日本語', 'Core']],
] as const)('one that can’t be had (%s) says why, and another can be picked', async (why, others) => {
  readHow();
  server.deck = deckView({ status: 'blocked', problems: { blocked: why } });
  await show();
  expect(at('blocked').text()).toContain(t(`blocked.${why}`));
  expect(names()).toEqual(others);
});

test('one that had come, and can no longer, stays with its answers next to the new one', async () => {
  server.deck = deckView({ status: 'blocked', problems: { blocked: 'missing' } });
  server.answers = [{ clientId: 'a', card: 1, deck: 5, rating: 3, reviewedAt: NOON, durationMs: 1, interval: 9 }];
  await show();
  await bring('Core');
  expect(server.decks).toMatchObject([{ status: 'blocked' }, { name: 'Core', status: 'asked' }]);
  expect(page.text()).toContain(t('start.preparing', { deck: 'Core' }));
});

test('a server that does not answer can be asked again', async () => {
  server.fails = () => 500;
  await show();
  expect(page.text()).toContain(studyI18n.t('study.review.loadFailed'));
  server.fails = () => undefined;
  await page.find('button').trigger('click');
  await settle();
  expect(at('names').exists()).toBe(true);
});
