import {
  type AnkiAbout,
  type AnkiCardsQuery,
  type AnkiLink,
  type AnkiLinks,
  type AnkiNames,
  type AnkiNote,
  type AnkiWords,
  MAX_WAITING_NOTES,
} from '@brigadasos/nadeshiko-shared/ankiAddon';
import { apiErrorStatus, handleApiError } from '~/utils/apiError';

const API = '/v1/user/anki';
/** Doing any of these again changes nothing, so an answer that got lost is only asked for once more. */
const REPEATED = { retry: 2, retryDelay: 1_000, timeout: 30_000 };

type Known = AnkiLinks & { reader: string | null };

const isGone = (error: unknown) => apiErrorStatus(error) === 404;

let questions = 0;
/** The last one, while it is on its way. */
let asking: { reader: string | null; answer: Promise<boolean> } | null = null;

/**
 * The reader's Anki through our add-on: which ones they have linked, and the notes made here that wait for one to open.
 * It needs neither AnkiConnect nor this computer, so it also works from a phone.
 */
export function useAnkiAddon() {
  const account = userStore();
  const sdk = useNadeshikoSdk();
  /**
   * Where the add-on is: its number in AnkiWeb, or the address of its file. Empty until there is one to install. What
   * Nuxt reads from the environment and looks like a number is one.
   */
  const place = String(useRuntimeConfig().public.ankiAddon ?? '');
  const state = useState<Known | null>('nd-anki-addon', () => null);

  const known = computed(() => (state.value?.reader === account.userId ? state.value : null));
  const links = computed(() => known.value?.links ?? []);
  const isLinked = computed(() => links.value.length > 0);
  const waiting = computed(() => (known.value?.notes ?? []).filter((note) => !note.error));
  const refused = computed(() => (known.value?.notes ?? []).filter((note) => note.error));
  const isWaiting = (word: string) => waiting.value.some((note) => note.word === word);
  /** Nothing goes into Anki for now, whatever they do. */
  const onHold = computed(() => known.value?.onHold ?? false);

  /** The Anki that was here last, of those that have told what they have. */
  const newest = computed<AnkiLink | null>(
    () =>
      links.value
        .filter((link) => link.collection)
        .sort((a, b) => (b.seenAt ?? b.createdAt) - (a.seenAt ?? a.createdAt))[0] ?? null,
  );
  /** What there is to choose from: its decks and note types. */
  const names = computed<AnkiNames | null>(() => newest.value?.collection ?? null);
  /** What a phone says of something that needs AnkiConnect, which can only be on the computer with Anki. */
  const phoneMessage = computed(() => {
    if (isLinked.value) return 'ankiAddon.phoneLinked';
    return place ? 'ankiAddon.phone' : 'anki.mobileUnreachable';
  });
  const options = computed(() => ({ words: true, reviews: true, ...account.preferences?.ankiAddon }));

  async function ask(reader: string | null, mine: number): Promise<boolean> {
    try {
      const found = await $fetch<AnkiLinks>(API);
      // An older question does not know what has been changed since.
      if (account.userId === reader && mine === questions) state.value = { ...found, reader };
      return true;
    } catch (error) {
      handleApiError('anki-addon:load-failed', error, { toastKey: false });
      return false;
    }
  }

  /** Asks the server. True when it answered. */
  function load(): Promise<boolean> {
    if (!import.meta.client || !account.isLoggedIn) return Promise.resolve(false);
    const mine = ++questions;
    const reader = account.userId;
    const answer = ask(reader, mine).finally(() => {
      if (mine === questions) asking = null;
    });
    asking = { reader, answer };
    return answer;
  }

  /** Asks once a visit, for whoever only needs to know whether there is an Anki. */
  function ensure(): Promise<boolean> {
    if (known.value) return Promise.resolve(true);
    return asking?.reader === account.userId ? asking.answer : load();
  }

  const body = (content: object) => ({ reader: Number(account.userId), ...content });

  /** Leaves a note for the next Anki of theirs that opens. There may be no room for one more, or no Anki any more. */
  async function send(note: AnkiNote): Promise<'sent' | 'full' | 'unlinked'> {
    if (waiting.value.length >= MAX_WAITING_NOTES) return 'full';
    const id = crypto.randomUUID();
    try {
      await $fetch(`${API}/notes`, { method: 'POST', body: body({ id, note }), ...REPEATED });
    } catch (error) {
      const status = apiErrorStatus(error);
      // Somebody else has signed in meanwhile, in another tab: the next one they press is theirs.
      if (status === 403) await account.getBasicInfo();
      // They filled it, or disconnected it, somewhere else.
      const isFull = status === 409;
      if (!isFull && !isGone(error)) throw error;
      await load();
      return isFull ? 'full' : 'unlinked';
    }
    const sent = { id, word: note.word ?? null, error: null, at: Date.now() };
    if (known.value) state.value = { ...known.value, notes: [sent, ...known.value.notes] };
    return 'sent';
  }

  /** Does something and reads everything again, whatever came of it. */
  async function change(what: string, act: () => Promise<unknown>): Promise<boolean> {
    try {
      await act();
      return true;
    } catch (error) {
      handleApiError(`anki-addon:${what}-failed`, error);
      return false;
    } finally {
      await load();
    }
  }
  /** Deletes something. One that is not there any more is what was wanted. */
  const remove = (what: string, path: string) =>
    change(what, async () => {
      try {
        await $fetch(`${API}/${path}`, { method: 'DELETE', ...REPEATED });
      } catch (error) {
        if (!isGone(error)) throw error;
      }
    });

  const removeNote = (id: string) => remove('note', `notes/${id}`);
  const disconnect = (id: string) => remove('disconnect', `links/${id}`);

  /** Which cards their vocabulary comes from. */
  const setWords = (words: AnkiWords) =>
    change('words', () => $fetch(`${API}/words`, { method: 'PUT', body: body(words), ...REPEATED }));

  /** Asks for the whole history of some decks. The first of their Ankis to open sends it. */
  const askHistory = (cards: AnkiCardsQuery) =>
    change('history', () => $fetch(`${API}/history`, { method: 'PUT', body: body(cards), ...REPEATED }));
  const forgetHistory = () => remove('history', 'history');
  const history = computed(() => links.value.find((link) => link.history)?.history ?? null);

  async function setOption(name: 'words' | 'reviews', on: boolean): Promise<void> {
    const before = account.preferences;
    const ankiAddon = { ...options.value, [name]: on };
    account.preferences = { ...before, ankiAddon };
    try {
      await sdk.updateUserPreferences({ ankiAddon });
    } catch (error) {
      account.preferences = { ...account.preferences, ankiAddon: before?.ankiAddon };
      handleApiError('anki-addon:option-failed', error);
    }
  }

  return {
    place,
    known,
    links,
    isLinked,
    newest,
    names,
    waiting,
    refused,
    isWaiting,
    onHold,
    phoneMessage,
    options,
    history,
    load,
    ensure,
    send,
    removeNote,
    disconnect,
    setWords,
    setOption,
    askHistory,
    forgetHistory,
  };
}

/** The Anki that shows a code, and what the reader answers. */
export const ankiCodeApi = {
  look: (code: string) => $fetch<{ about: AnkiAbout; createdAt: number }>(`${API}/code`, { query: { code } }),
  answer: (code: string, approve: boolean, reader: number) =>
    $fetch(`${API}/code`, { method: 'POST', body: { code, approve, reader }, ...REPEATED }),
};
