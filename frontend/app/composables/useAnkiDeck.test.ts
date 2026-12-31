// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { defineComponent, nextTick, reactive, type Ref, ref } from 'vue';
import { MAX_ANKI_DECKS } from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { AnkiKeptDeck } from '@brigadasos/nadeshiko-shared/ankiKept';
import { ankiAddonServer, ankiLink } from '../../test/anki-addon-server';
import { ankiDeckServer, deckView } from '../../test/anki-deck-server';
import { fetchFrom } from '../../test/fetch-from';
import { NOON } from '../../test/study-fixtures';
import { studyI18n } from '../../test/study-i18n';
import { useAnkiAddon } from '~/composables/useAnkiAddon';
import { useAnkiDeck, useAnkiDoor } from '~/composables/useAnkiDeck';
import { useAnkiOffers } from '~/composables/useAnkiOffers';
import { useComingBack } from '~/composables/useComingBack';
import { deckOutbox } from '~/utils/ankiDeck';
import { handleApiError } from '~/utils/apiError';

/** The decks of the reader's Anki for whoever asks for them, and the ones that can come. */

const captured: string[] = [];
vi.mock('~/utils/posthogClient', () => ({ posthog: { capture: (event: string) => void captured.push(event) } }));
vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: vi.fn(),
}));
const account = reactive({ userId: '7' as string | null, isLoggedIn: true });
const config = { ankiAddon: '123', cardOrigin: 'https://cards.test' };
const states = new Map<string, Ref>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) states.set(key, ref(init()));
  return states.get(key);
});
vi.stubGlobal('userStore', () => account);
vi.stubGlobal('useRuntimeConfig', () => ({ public: config }));
vi.stubGlobal('useNadeshikoSdk', () => ({}));
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useAnkiAddon', useAnkiAddon);
vi.stubGlobal('useComingBack', useComingBack);

enableAutoUnmount(afterEach);
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
let server: ReturnType<typeof ankiDeckServer>;
let addon: ReturnType<typeof ankiAddonServer>;
/** What `use` gives, on a page that is open. */
async function on<T>(use: () => T): Promise<T> {
  let given: T | undefined;
  mount(
    defineComponent({
      setup() {
        given = use();
        return () => null;
      },
    }),
  );
  await settle();
  return given as T;
}
/** They were in another tab, and come back to this one. */
async function comeBack() {
  const seen = vi.spyOn(document, 'visibilityState', 'get');
  for (const state of ['hidden', 'visible'] as const) {
    seen.mockReturnValue(state);
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOON });
  vi.clearAllMocks();
  captured.length = 0;
  localStorage.clear();
  states.clear();
  Object.assign(account, { userId: '7', isLoggedIn: true });
  Object.assign(config, { ankiAddon: '123', cardOrigin: 'https://cards.test' });
  server = ankiDeckServer(deckView());
  addon = ankiAddonServer([ankiLink()]);
  vi.stubGlobal('$fetch', fetchFrom(server, addon));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the decks', () => {
  test('are of whoever is signed in, and are asked for again when that changes', async () => {
    const { decks } = await on(useAnkiDeck);
    expect(decks.value.map(({ name }) => name)).toEqual(['Mining::日本語']);
    server.fails = () => 0;
    account.userId = '8';
    await nextTick();
    expect(decks.value).toEqual([]);
  });

  test('are read again when they come back to the page, or while they wait for their Anki', async () => {
    const waits = ref(false);
    const { decks } = await on(() => {
      const anki = useAnkiDeck();
      anki.lookWhile(() => waits.value);
      return anki;
    });
    server.deck = deckView({ name: 'Core' });
    await settle(60_000);
    expect(decks.value[0]?.name).toBe('Mining::日本語');
    await comeBack();
    expect(decks.value[0]?.name).toBe('Core');
    server.deck = deckView({ name: 'Other' });
    waits.value = true;
    await settle(2_000);
    expect(decks.value[0]?.name).toBe('Other');
  });

  test('stay as they were when a change does not go through', async () => {
    server.deck = deckView({ status: 'paused', problems: { idle: true } });
    const { decks, busy, resume } = await on(useAnkiDeck);
    server.fails = (method) => (method === 'PATCH' ? 500 : undefined);
    await resume([5]);
    expect(handleApiError).toHaveBeenCalledExactlyOnceWith('anki-deck:not-resumed', expect.anything());
    expect([decks.value[0]?.status, busy.value, captured]).toEqual(['paused', false, []]);
    server.fails = () => undefined;
    await resume([5]);
    expect(server.seen.findLast(({ method }) => method === 'PATCH')?.body).toEqual({ deck: 5, reader: 7 });
    expect([decks.value[0]?.status, captured]).toEqual(['ready', ['anki_deck_resumed']]);
  });

  test('have answers that are not in Anki: the ones there, and those that only this device has', async () => {
    const answer = { deck: 5, rating: 3, reviewedAt: NOON, durationMs: 1, interval: 9 } as const;
    server.answers = [{ ...answer, clientId: 'a', card: 1 }];
    server.fails = (_method, path) => (path === '/reviews' ? 0 : undefined);
    deckOutbox(7).add({ ...answer, clientId: 'b', key: '3' });
    deckOutbox(7).add({ ...answer, clientId: 'c', key: '4', deck: 6 });
    const { decks, unsent, outside } = await on(useAnkiDeck);
    expect(unsent.value).toBe(2);
    expect(decks.value.map(outside)).toEqual([2]);
  });

  test('are chosen where there is an add-on for it, or else a file is brought', async () => {
    const path = async () => (await on(useAnkiDoor)).path.value;
    server.deck = null;
    expect(await path()).toBe('/study#anki');
    config.ankiAddon = '';
    expect(await path()).toBe('/study/import?from=anki');
    Object.assign(config, { ankiAddon: '123', cardOrigin: '' });
    expect(await path()).toBe('/study/import?from=anki');
  });
});

describe('the ones that can come', () => {
  const offers = () => on(() => useAnkiOffers(useAnkiDeck()));
  const names = (from: Awaited<ReturnType<typeof offers>>) => from.offers.value.map(({ name }) => name);

  test('are not the ones that are here, nor what is inside them or has them inside', async () => {
    server.names = ['Mining::日本語', 'Mining::日本語::Verbs', 'Mining', 'Core', 'Core::1', 'Core::2'];
    const found = await offers();
    expect(found.offers.value).toEqual([
      { name: 'Core', about: studyI18n.t('ankiDeck.withInside', { count: 2 }, 2) },
      { name: 'Core::1', about: '' },
      { name: 'Core::2', about: '' },
    ]);
    expect(found.room.value).toBe(MAX_ANKI_DECKS - 1);
  });

  test('begin with the one they review most', async () => {
    Object.assign(server, { deck: null, main: 'Core' });
    const found = await offers();
    expect(names(found)).toEqual(['Core', 'Default', 'Mining::日本語']);
    expect(found.offers.value[0]?.about).toBe(studyI18n.t('ankiDeck.most'));
  });

  test('have one that is here only when that turns FSRS on, and one that could never come gives its place', async () => {
    server.names = ['Mining', 'Mining::Old'];
    server.deck = deckView({ name: 'Mining', status: 'blocked', problems: { blocked: 'fsrs' } });
    expect(names(await offers())).toEqual(['Mining']);
    server.deck = deckView({ name: 'Mining', status: 'blocked', problems: { blocked: 'big' }, sentAt: null });
    states.clear();
    expect(names(await offers())).toEqual(['Mining::Old']);
  });

  test('can be none, or have no room', async () => {
    server.names = ['Mining::日本語'];
    expect((await offers()).step.value).toBe('none');
    states.clear();
    server.names = ['Mining::日本語', 'Core'];
    server.decks = Array.from({ length: MAX_ANKI_DECKS }, (_, n) => deckView({ id: n + 5, name: `Deck ${n}` }));
    expect((await offers()).step.value).toBe('full');
  });

  test('are told by an Anki some seconds after they connect it in another tab', async () => {
    Object.assign(server, { deck: null, names: [] });
    addon.links = [];
    const { step } = await offers();
    expect(step.value).toBe('connect');
    addon.links = [ankiLink()];
    await comeBack();
    expect(step.value).toBe('reading');
    server.names = ['Core'];
    await settle(2_000);
    expect(step.value).toBe('choose');
  });

  test('are asked for again when the server did not answer', async () => {
    addon.fails = () => 500;
    server.fails = () => 500;
    const { step, askAgain } = await offers();
    expect(step.value).toBe('failed');
    addon.fails = () => undefined;
    server.fails = () => undefined;
    await askAgain();
    // Once it is known that they have an Anki, its decks are asked for again.
    await settle();
    expect(step.value).toBe('choose');
  });
});

describe('what the cards of a deck that left Anki had of their own there', () => {
  const one = (over: Partial<AnkiKeptDeck> = {}): AnkiKeptDeck => ({
    id: 90,
    deck: 3,
    files: null,
    full: false,
    ...over,
  });
  const looked = () => server.seen.filter(({ method, path }) => method === 'GET' && path === '').length;

  test('is looked at now and then until it is all here, which is said once', async () => {
    server.kept = [one()];
    const came = vi.fn();
    const { load, left } = await on(() => {
      const anki = useAnkiDeck();
      anki.lookAtKept(came);
      return anki;
    });
    await load();
    const before = looked();
    server.kept = [one({ files: { here: 3, all: 9 } })];
    await settle(10_000);
    expect(looked()).toBe(before + 1);
    expect(left.value).toMatchObject([{ files: { here: 3, all: 9 } }]);
    expect(came).not.toHaveBeenCalled();
    server.kept = [];
    await settle(10_000);
    expect(came).toHaveBeenCalledTimes(1);
    const last = looked();
    await settle(60_000);
    expect(looked()).toBe(last);
  });

  test('stays there if they would rather', async () => {
    server.kept = [one(), one({ id: 91, deck: 4 })];
    const { load, left, leaveKept } = await on(useAnkiDeck);
    await load();
    await leaveKept(90);
    expect(server.seen).toContainEqual({ method: 'DELETE', path: '/kept/90', body: { reader: 7 } });
    expect(left.value.map(({ id }) => id)).toEqual([91]);
  });
});
