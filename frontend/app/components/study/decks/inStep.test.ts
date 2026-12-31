// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { computed, defineComponent, reactive, type Ref, ref } from 'vue';
import type { AnkiDeckView } from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { StudyImport } from '@brigadasos/nadeshiko-shared/studyImport';
import { ankiDeckServer, deckView, deckWith, keptImport } from '../../../../test/anki-deck-server';
import { fetchFrom, type PretendServer } from '../../../../test/fetch-from';
import { importedByNuxt, studyComponents, studyStubs } from '../../../../test/study-components';
import { NOON, studyDeck } from '../../../../test/study-fixtures';
import { studyI18n, studyI18nPlugin } from '../../../../test/study-i18n';
import * as ankiDecks from '~/composables/useAnkiDeck';
import * as news from '~/composables/useAnkiDeckNews';
import * as comingBack from '~/composables/useComingBack';
import * as keeping from '~/composables/useKeepDeck';
import { handleApiError } from '~/utils/apiError';
import { decksOf } from '~/utils/studyDecks';
import { useToastError } from '~/utils/toast';
import InStep from './InStep.vue';

/** What a deck has to do with their Anki, in its settings. Only the server is a double. */

const captured: Array<[string, unknown]> = [];
vi.mock('~/utils/posthogClient', () => ({
  posthog: { capture: (event: string, data: unknown) => void captured.push([event, data]) },
}));
vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: vi.fn(),
}));
vi.mock('~/utils/toast', () => ({ useToastError: vi.fn() }));

const states = new Map<string, Ref>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) states.set(key, ref(init()));
  return states.get(key);
});
vi.stubGlobal('userStore', () => reactive({ userId: '7', isLoggedIn: true }));
vi.stubGlobal('useRuntimeConfig', () => ({ public: { ankiAddon: '123', cardOrigin: 'https://cards.test' } }));
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('usePhone', () => ref(false));
vi.stubGlobal('useFormat', () => ({
  formatNumber: (value: number) => value.toLocaleString('en'),
  formatPercent: (part: number) => `${Math.round(part * 100)}%`,
}));
importedByNuxt(ankiDecks, news, keeping, comingBack);
/** The decks of here, which are read again when one of their Anki stays or goes back. */
const decks = ref([studyDeck()]);
const load = vi.fn(async () => {
  decks.value = decks.value.map((deck) => ({ ...deck, anki: server.deck ? 5 : null }));
});
vi.stubGlobal('useStudy', () => ({ load }));
const said: Array<{ message: string; action?: string; run?: () => unknown }> = [];
vi.stubGlobal('useActionToast', () => (message: string, action?: string, run?: () => unknown) => {
  said.push({ message, action, run });
});

const t = (key: string, values: Record<string, unknown> = {}, count = 1) =>
  studyI18n.t(`ankiDeck.${key}`, values, count);

let server: ReturnType<typeof ankiDeckServer>;
/** How the import that keeps the deck goes, each time that it is asked: a number is a refusal. */
let steps: Array<Partial<StudyImport> | number>;
let undone: number | undefined;
const imports: PretendServer = {
  answer(method, path) {
    if (!path.endsWith('/study/imports/90') && !path.endsWith('/study/imports/90/undo')) return null;
    if (method === 'POST') {
      if (undone) return { status: undone };
      server.deck = deckView();
      return { status: 200, body: { import: keptImport({ status: 'undone' }) } };
    }
    const next = steps.shift() ?? { status: 'done', progress: 1 };
    if (typeof next === 'number') return { status: next };
    if (next.status === 'done') server.deck = null;
    if (next.status === 'failed') server.decks = server.decks.map((view) => ({ ...view, leaving: null }));
    return { status: 200, body: { import: keptImport(next) } };
  },
};

/** The settings of the deck, as the page has it. */
const Settings = defineComponent({
  components: { InStep },
  setup() {
    const { decks: anki } = ankiDecks.useAnkiDeck();
    return { deck: computed(() => decksOf({ decks: decks.value }, anki.value)[0]) };
  },
  template: '<InStep v-if="deck?.anki" :deck="deck" />',
});
enableAutoUnmount(afterEach);
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
async function show(view: Partial<AnkiDeckView> = {}) {
  server = Object.assign(server, { deck: deckView(view) });
  const page = mount(Settings, {
    attachTo: document.body,
    global: { plugins: [studyI18nPlugin], components: studyComponents, stubs: studyStubs },
  });
  await settle();
  const at = (name: string) => page.find(`[data-testid="study-deck-${name}"]`);
  return {
    page,
    at,
    step: () => {
      const { 'aria-checked': checked, disabled } = at('step').attributes();
      return { checked: checked === 'true', disabled: disabled !== undefined };
    },
    /** What the line says under its name. */
    about: () => page.findAll('.study-line__name small').map((line) => line.text())[0],
    told: () => page.findAll('.in-step__told li').map((line) => line.text()),
    press: async (name: string) => {
      await at(name).trigger('click');
      await settle();
    },
    /** They turn it off. */
    leave: async () => {
      await at('step').trigger('click');
      await settle();
    },
  };
}
const asked = () => server.seen.filter(({ path }) => path === '/keep').map(({ body }) => body);

beforeEach(() => {
  vi.useFakeTimers({ now: NOON });
  vi.clearAllMocks();
  states.clear();
  captured.length = 0;
  said.length = 0;
  steps = [];
  undone = undefined;
  server = ankiDeckServer();
  vi.stubGlobal('$fetch', fetchFrom(server, imports));
  decks.value = [studyDeck({ id: deckWith(5), name: 'Mining', anki: 5, cards: 0, sources: [] })];
});
afterEach(() => vi.useRealTimers());

test('goes on in step with Anki until they say yes, once they know what stays', async () => {
  const { at, step, told, press, leave } = await show();
  expect(step().checked).toBe(true);
  await leave();
  expect(at('keep-window').get('h2').text()).toBe('Keep Mining only here?');
  expect(told()).toEqual(['cards', 'goOn', 'own', 'there', 'look'].map((what) => t(`keep.${what}`)));
  await press('keep-cancel');
  expect(at('keep-window').exists()).toBe(false);
  expect(step().checked).toBe(true);
  expect(asked()).toEqual([]);
});

test('says how far it is, then that it is done, and can be taken back', async () => {
  steps = [{ progress: 0.4 }, 0, { progress: 0.8 }];
  const { page, at, step, about, press, leave } = await show();
  await leave();
  await press('keep-go');
  expect(asked()).toEqual([{ deck: 5, timeZone: expect.any(String), reader: 7 }]);
  expect([step().checked, step().disabled]).toEqual([false, true]);
  await settle(700);
  expect(at('keep-share').attributes('value')).toBe('0.4');
  expect(about()).toBe('Keeping it only here: 40%');
  await settle(10_000);
  // Its settings are now those of any other deck.
  expect(page.find('[data-testid="study-deck-step"]').exists()).toBe(false);
  expect(said).toMatchObject([{ message: 'Mining is only in Nadeshiko now', action: 'Undo' }]);
  expect(captured).toEqual([['anki_deck_kept', { cards: 650 }]]);

  load.mockClear();
  await said[0]?.run?.();
  await settle();
  expect(captured.at(-1)).toEqual(['study_import_undone', { source: 'anki', kept: true }]);
  expect(load).toHaveBeenCalledTimes(1);
  expect(step().checked).toBe(true);
});

test('whoever comes back while it goes on sees how far it is, and hears of its end once', async () => {
  steps = [{ progress: 0.5 }];
  const { page, step, about } = await show({ leaving: '90' });
  expect(step().disabled).toBe(true);
  // The same deck on the page under its settings.
  await show({ leaving: '90' });
  await settle(700);
  expect(about()).toBe('Keeping it only here: 50%');
  page.unmount();
  await settle(10_000);
  expect(said).toHaveLength(1);
});

test('one that cannot go back to their Anki says why', async () => {
  const { press, leave } = await show();
  await leave();
  await press('keep-go');
  await settle(10_000);
  undone = 400;
  load.mockClear();
  await said[0]?.run?.();
  expect(handleApiError).toHaveBeenCalledExactlyOnceWith('study:import-undo-failed', expect.anything(), {
    toastKey: 'ankiDeck.keep.stuck',
  });
  expect(load).not.toHaveBeenCalled();
});

describe('when it does not go', () => {
  test('to its end, it can be asked for again', async () => {
    steps = [{ status: 'failed' }];
    const { at, step, press, leave } = await show();
    await leave();
    await press('keep-go');
    await settle(700);
    expect(useToastError).toHaveBeenCalledExactlyOnceWith(t('keep.failed'));
    expect([step().checked, step().disabled]).toEqual([true, false]);
    await press('keep-go');
    await settle(10_000);
    expect(asked()).toHaveLength(2);
    expect(said).toHaveLength(1);
    expect(at('keep-window').exists()).toBe(false);
  });

  test.each([
    [409, { toastKey: 'ankiDeck.keep.busy' }],
    [500, {}],
  ])('because the server says %i, nothing has changed', async (status, how) => {
    server.fails = (_method, path) => (path === '/keep' ? status : undefined);
    const { at, step, press, leave } = await show();
    await leave();
    await press('keep-go');
    expect(handleApiError).toHaveBeenCalledExactlyOnceWith('anki-deck:not-kept', expect.anything(), how);
    expect([step().checked, step().disabled]).toEqual([true, false]);
    expect(at('keep-go').exists()).toBe(true);
    expect(said).toEqual([]);
  });
});

describe('what cannot be only here', () => {
  test('is counted when it is some of its cards', async () => {
    const { told, leave } = await show({ cards: 650, onlyThere: 12 });
    await leave();
    expect(told()[0]).toBe(t('keep.some', { count: 638 }, 638));
    expect(told().at(-1)).toBe(t('keep.rest', { count: 12 }, 12));
  });

  test('is the deck when none of them has a word', async () => {
    const { at, leave } = await show({ cards: 30, onlyThere: 30 });
    await leave();
    expect(at('keep-why').text()).toBe(t('keep.none'));
    expect(at('keep-go').exists()).toBe(false);
  });

  test('is the deck while its history is not here, which is looked for', async () => {
    const { at, leave } = await show({ whole: false });
    const before = server.seen.length;
    await settle(10_000);
    expect(server.seen).toHaveLength(before);
    await leave();
    expect(at('keep-why').text()).toBe(t('keep.notYet'));
    expect(at('keep-window').find('a').exists()).toBe(false);
    server.deck = deckView();
    await settle(2_000);
    expect(at('keep-go').exists()).toBe(true);
  });

  test('and with no Anki connected, it leads to how to do it', async () => {
    server.names = [];
    const { at, about, leave } = await show({ whole: false });
    expect(about()).toBe(t('alone.title'));
    await leave();
    expect(at('keep-window').get('a').attributes('href')).toBe('/study/settings#anki');
  });

  test('is one that has no cards here yet', async () => {
    const { step, about } = await show({ status: 'asked', cards: 0, whole: false });
    expect(step().disabled).toBe(true);
    expect(about()).toBe(t('asked'));
  });
});

describe('says what they should know', () => {
  const answer = (clientId: string) =>
    ({ clientId, card: 1, deck: 5, rating: 3, reviewedAt: NOON, durationMs: 1, interval: 9 }) as const;

  test('of their answers: how many wait, why, and those that did not go in', async () => {
    server.answers = [answer('a'), answer('b')];
    const { page, about, at } = await show({ refused: 1 });
    expect(about()).toContain(t('waiting', { count: 2 }, 2));
    expect(at('step-lines').text()).toBe(t('refused', { count: 1 }, 1));
    page.unmount();
    // Opening Anki would not bring them in.
    const held = await show({ onHold: true });
    expect(held.about()).toBe(t('hold.title'));
    expect(held.at('step-lines').exists()).toBe(false);
  });

  test('of what only works in Anki', async () => {
    const { page, about } = await show({ problems: { cards: { typing: 1, remote: 300 }, files: 12 } });
    expect(page.findAll('[data-testid="study-deck-step-lines"] li').map((line) => line.text())).toEqual([
      t('only.typing', { count: 1 }, 1),
      t('only.remote', { count: 300 }, 300),
      t('only.files', { count: 12, file: '10 MB', all: '2 GB' }, 12),
    ]);
    expect(about()).toBeUndefined();
  });
});
