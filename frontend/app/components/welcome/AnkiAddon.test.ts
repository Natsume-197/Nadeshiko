// @vitest-environment happy-dom
import type { AnkiLink, AnkiNames } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { computed, ref } from 'vue';
import { createI18n } from 'vue-i18n';
import es from '../../../i18n/locales/es.json';
import WelcomeAnkiAddon from './AnkiAddon.vue';

const i18n = createI18n<{ message: typeof es }, 'es', false>({ legacy: false, locale: 'es', messages: { es } });
vi.stubGlobal('useI18n', () => i18n.global);

const NAMES: AnkiNames = { decks: ['Kanji', 'Core', 'Core::Frases', 'Mining'], noteTypes: [], main: 'Core' };
const link = (more: Partial<AnkiLink> = {}) =>
  ({ id: 'a', collection: NAMES, wordsAt: null, createdAt: 1, seenAt: null, ...more }) as AnkiLink;
/** What the server says the next time it is asked. Null: it does not answer. */
let there: AnkiLink[] | null;
const known = ref<{ links: AnkiLink[] } | null>(null);
const links = computed(() => known.value?.links ?? []);
const options = ref({ words: true });
const addon = {
  known,
  links,
  options,
  isLinked: computed(() => links.value.length > 0),
  names: computed(() => links.value[0]?.collection ?? null),
  load: vi.fn(async () => {
    if (there) known.value = { links: there };
    return there !== null;
  }),
  setWords: vi.fn(async (_: { decksQuery: string }) => true),
  setOption: vi.fn(),
};
vi.stubGlobal('useAnkiAddon', () => addon);

interface Config {
  decks_query: string;
  word_field: string;
  reading_field: string | null;
  mature_interval_days: number;
  last_refresh_at: string | null;
}
const overview = ref<{ counts: { known: number; learning: number }; ankiConfig: Config | null } | null>(null);
let counted: typeof overview.value;
vi.stubGlobal('useVocabulary', () => ({
  overview,
  loadOverview: async () => {
    overview.value = counted;
  },
}));
const configOf = (search: string, at: string | null): Config => ({
  decks_query: search,
  word_field: 'Word',
  reading_field: 'Reading',
  mature_interval_days: 30,
  last_refresh_at: at,
});

enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  localStorage.clear();
  there = [link()];
  known.value = null;
  options.value = { words: true };
  overview.value = null;
  counted = { counts: { known: 0, learning: 0 }, ankiConfig: null };
});
afterEach(() => vi.useRealTimers());

const CORE = 'deck:"Core" -is:new -is:suspended';
const later = async () => {
  await vi.advanceTimersByTimeAsync(3_000);
  await flushPromises();
};
async function render() {
  const page = mount(WelcomeAnkiAddon, {
    attachTo: document.body,
    global: { plugins: [i18n], stubs: { StudyAnkiSteps: { template: '<p>Pega este código</p>' } } },
  });
  await flushPromises();
  const ask = async () => {
    await page.get('form').trigger('submit');
    await flushPromises();
  };
  return { page, ask };
}

test('from nothing: they connect it, choose the decks, and the words come by themselves', async () => {
  there = [];
  const { page, ask } = await render();
  expect(page.text()).toContain('Pega este código');
  // The page that Anki opens brings them back here.
  expect(Number(localStorage.getItem('nd-anki-welcome'))).toBeGreaterThan(0);

  there = [link({ collection: null })];
  await later();
  expect(page.text()).toContain('Leyendo los nombres de tus mazos');
  expect(localStorage.getItem('nd-anki-welcome')).toBe('0');

  there = [link()];
  await later();
  // The one they review most, with what is inside it.
  expect(page.findAll('label').map((one) => one.text())).toEqual(['Core', 'Kanji', 'Core › Frases', 'Mining']);
  expect(page.findAll<HTMLInputElement>('input').map(({ element }) => element.checked)).toEqual([
    true,
    false,
    true,
    false,
  ]);
  await page.findAll('input')[3]?.setValue();
  await ask();
  expect(addon.setWords).toHaveBeenCalledExactlyOnceWith({
    decksQuery: '(deck:"Core" OR deck:"Mining") -is:new -is:suspended',
    wordField: 'Expression',
    readingField: null,
    matureIntervalDays: 21,
  });
  expect(page.text()).toContain('Esperando a tu Anki');

  // On their way, and not counted yet.
  there = [link({ wordsAt: 5 })];
  await later();
  expect(page.emitted('brought')).toBeUndefined();
  counted = { counts: { known: 3, learning: 1 }, ankiConfig: configOf('', '2026-12-28') };
  await later();
  expect(page.emitted('brought')).toHaveLength(1);
});

test('they do not have to wait', async () => {
  const { page, ask } = await render();
  await ask();
  await page.get('button').trigger('click');
  expect(page.emitted('skip')).toHaveLength(1);
});

test('the same decks as the last time have nothing new to send, and what they said of their notes stays', async () => {
  options.value = { words: false };
  counted = { counts: { known: 9, learning: 0 }, ankiConfig: configOf(CORE, '2026-12-27') };
  const { page, ask } = await render();
  await ask();
  expect(addon.setOption).toHaveBeenCalledWith('words', true);
  expect(addon.setWords).toHaveBeenCalledWith({
    decksQuery: CORE,
    wordField: 'Word',
    readingField: 'Reading',
    matureIntervalDays: 30,
  });
  expect(page.emitted('brought')).toHaveLength(1);
});

test('decks without words: says so, and others can be chosen', async () => {
  const { page, ask } = await render();
  await ask();
  there = [link({ wordsAt: 5 })];
  counted = { counts: { known: 0, learning: 0 }, ankiConfig: configOf(CORE, '2026-12-28') };
  await later();
  expect(page.get('[role="alert"]').text()).toContain('No se encontraron palabras');
  expect(page.find('form').exists()).toBe(true);
  expect(page.emitted('brought')).toBeUndefined();
});

test('nothing goes on when the decks could not be saved, or nobody answers', async () => {
  addon.setWords.mockResolvedValueOnce(false);
  const { page, ask } = await render();
  await ask();
  expect(page.find('form').exists()).toBe(true);
  page.unmount();

  there = null;
  known.value = null;
  const other = await render();
  expect(other.page.text()).toContain('Reintentar');
  there = [link()];
  await other.page.get('button').trigger('click');
  await flushPromises();
  expect(other.page.find('form').exists()).toBe(true);
});
