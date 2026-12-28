import { MAX_WAITING_NOTES } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { reactive, ref } from 'vue';
import { ankiAddonServer, ankiLink } from '../../test/anki-addon-server';
import { fetchFrom } from '../../test/fetch-from';

vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: vi.fn(),
}));

const account = reactive({
  userId: '7' as string | null,
  isLoggedIn: true,
  preferences: {} as { ankiAddon?: { words?: boolean; reviews?: boolean } },
});
const updateUserPreferences = vi.fn();
let place: string | number = '';
let state: ReturnType<typeof ref>;
vi.stubGlobal('userStore', () => account);
vi.stubGlobal('useNadeshikoSdk', () => ({ updateUserPreferences }));
vi.stubGlobal('useRuntimeConfig', () => ({ public: { ankiAddon: place } }));
vi.stubGlobal('useState', () => state);

import { handleApiError } from '~/utils/apiError';
import { useAnkiAddon } from './useAnkiAddon';

const note = { deck: 'Mining', model: 'Lapis', fields: { Expression: '猫' }, tags: [], media: [], word: '猫' };
let server: ReturnType<typeof ankiAddonServer>;
const questions = () => server.seen.filter(({ method, path }) => method === 'GET' && path === '').length;

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(account, { userId: '7', isLoggedIn: true, preferences: {} });
  place = '';
  state = ref(null);
  server = ankiAddonServer([ankiLink()]);
  vi.stubGlobal('$fetch', fetchFrom(server));
});

describe('knowing whether there is an Anki', () => {
  test('is asked once by everything that wants to know at the same time', async () => {
    const [card, menu] = [useAnkiAddon(), useAnkiAddon()];
    expect(card.isLinked.value).toBe(false);
    expect(await Promise.all([card.load(), menu.ensure(), card.ensure()])).toEqual([true, true, true]);
    await menu.ensure();

    expect(questions()).toBe(1);
    expect(menu.isLinked.value).toBe(true);
  });

  test('is not asked for a visitor', async () => {
    account.isLoggedIn = false;
    expect(await useAnkiAddon().ensure()).toBe(false);
    expect(questions()).toBe(0);
  });

  test('is asked again after it could not be answered', async () => {
    server.fails = () => 500;
    const addon = useAnkiAddon();
    expect(await addon.ensure()).toBe(false);
    expect(handleApiError).toHaveBeenCalledWith('anki-addon:load-failed', expect.anything(), { toastKey: false });

    server.fails = () => undefined;
    expect(await addon.ensure()).toBe(true);
    expect(addon.isLinked.value).toBe(true);
  });

  test('is of whoever is signed in: another account starts from nothing, and an answer that comes late is not theirs', async () => {
    const addon = useAnkiAddon();
    await addon.load();
    const late = addon.load();
    account.userId = '8';
    expect(addon.known.value).toBeNull();
    await late;
    expect(addon.known.value).toBeNull();

    server.links = [];
    await addon.ensure();
    expect(addon.isLinked.value).toBe(false);
    expect(addon.known.value).not.toBeNull();
  });

  test('an older question does not undo a newer one', async () => {
    const answers: Array<(value: unknown) => void> = [];
    vi.stubGlobal('$fetch', () => new Promise((resolve) => answers.push(resolve)));
    const addon = useAnkiAddon();
    const [old, last] = [addon.load(), addon.load()];
    answers[1]?.({ links: [], notes: [] });
    await last;
    answers[0]?.({ links: [ankiLink()], notes: [] });
    await old;
    expect(addon.isLinked.value).toBe(false);
  });

  test('offers the names of the one that was open last', async () => {
    const collection = { decks: ['New'], noteTypes: [] };
    server.links = [
      ankiLink(),
      ankiLink({ id: '2', collection, seenAt: Date.UTC(2026, 11, 21) }),
      ankiLink({ id: '3', collection: null }),
    ];
    const addon = useAnkiAddon();
    await addon.load();
    expect(addon.names.value).toEqual(collection);
    expect(addon.newest.value?.id).toBe('2');
  });
});

describe('what a phone says', () => {
  test.each<[string, string | number, boolean, string]>([
    ['nothing to install yet', '', false, 'anki.mobileUnreachable'],
    ['a number of AnkiWeb, which Nuxt reads as one', 1234567890, false, 'ankiAddon.phone'],
    ['their Anki is linked', '', true, 'ankiAddon.phoneLinked'],
  ])('%s', async (_, where, linked, text) => {
    place = where;
    if (!linked) server.links = [];
    const addon = useAnkiAddon();
    await addon.load();
    expect(addon.phoneMessage.value).toBe(text);
    expect(addon.place).toBe(String(where));
  });
});

describe('a note for when Anki opens', () => {
  test('is known to be on its way right after it leaves', async () => {
    const addon = useAnkiAddon();
    await addon.load();
    expect(await addon.send(note)).toBe('sent');

    const [sent] = server.seen.filter(({ method }) => method === 'POST');
    expect(sent).toEqual({
      method: 'POST',
      path: 'notes',
      body: { reader: 7, id: expect.stringMatching(/^[\da-f-]{36}$/), note },
    });
    expect(addon.isWaiting('猫')).toBe(true);
    expect(addon.isWaiting('犬')).toBe(false);
    expect(questions()).toBe(1);
  });

  test('does not leave when too many wait already', async () => {
    server.notes = Array.from({ length: MAX_WAITING_NOTES }, (_, n) => ({ id: `${n}`, word: 'x', error: null, at: 0 }));
    const addon = useAnkiAddon();
    await addon.load();
    expect(await addon.send(note)).toBe('full');
    expect(server.seen.filter(({ method }) => method === 'POST')).toEqual([]);
  });

  test('finds out that the Anki was disconnected somewhere else', async () => {
    const addon = useAnkiAddon();
    await addon.load();
    server.links = [];
    expect(await addon.send(note)).toBe('unlinked');
    expect(addon.isLinked.value).toBe(false);
  });

  test('one that Anki refused is not on its way, and can be taken away', async () => {
    server.notes = [
      { id: 'a', word: '犬', error: null, at: 2 },
      { id: 'b', word: '猫', error: 'duplicate', at: 1 },
    ];
    const addon = useAnkiAddon();
    await addon.load();
    expect(addon.isWaiting('猫')).toBe(false);
    expect(addon.waiting.value.map(({ id }) => id)).toEqual(['a']);
    expect(addon.refused.value.map(({ id }) => id)).toEqual(['b']);

    expect(await addon.removeNote('b')).toBe(true);
    // Another tab did it first.
    expect(await addon.removeNote('b')).toBe(true);
    expect(addon.refused.value).toEqual([]);
    expect(handleApiError).not.toHaveBeenCalled();
  });
});

describe('what the reader changes', () => {
  test('asks for a history, and can forget about it', async () => {
    const wish = { decksQuery: 'deck:"Mining"', wordField: 'Expression', readingField: null };
    const addon = useAnkiAddon();
    await addon.load();
    expect(addon.history.value).toBeNull();
    expect(await addon.askHistory(wish)).toBe(true);
    expect(addon.history.value).toEqual({ ...wish, import: null });
    expect(await addon.forgetHistory()).toBe(true);
    expect(addon.history.value).toBeNull();
  });

  test('says when it could not be done, and shows how things are', async () => {
    const addon = useAnkiAddon();
    await addon.load();
    server.fails = (method) => (method === 'DELETE' ? 500 : undefined);
    expect(await addon.disconnect('1')).toBe(false);
    expect(handleApiError).toHaveBeenCalledWith('anki-addon:disconnect-failed', expect.anything());
    expect(addon.isLinked.value).toBe(true);
  });

  test('turns off one thing without touching the other, and puts it back when it was not saved', async () => {
    const addon = useAnkiAddon();
    expect(addon.options.value).toEqual({ words: true, reviews: true });
    await addon.setOption('words', false);
    expect(updateUserPreferences).toHaveBeenCalledExactlyOnceWith({ ankiAddon: { words: false, reviews: true } });
    expect(addon.options.value).toEqual({ words: false, reviews: true });

    updateUserPreferences.mockRejectedValueOnce(new Error('offline'));
    await addon.setOption('reviews', false);
    expect(addon.options.value).toEqual({ words: false, reviews: true });
    expect(handleApiError).toHaveBeenCalledOnce();
  });
});
