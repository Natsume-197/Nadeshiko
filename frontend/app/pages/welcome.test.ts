// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import { createI18n } from 'vue-i18n';
import es from '../../i18n/locales/es.json';
import { useFormat } from '~/composables/useFormat';
import { useStudySourceName } from '~/composables/useStudySourceName';
import { useWelcome } from '~/composables/useWelcome';
import { rememberAuthReturnTo } from '~/utils/authAnalytics';
import WelcomePage from './welcome.vue';

vi.mock('~/utils/apiError', () => ({ handleApiError: vi.fn() }));
/** Bringing the words of each app has its own tests. */
vi.mock('~/components/welcome/Import.vue', () => ({
  default: {
    props: ['app'],
    emits: ['brought', 'skip'],
    template: `<button @click="$emit('brought')">Traer de {{ app }}</button><button @click="$emit('skip')">Sin esperar</button>`,
  },
}));
const i18n = createI18n<{ message: typeof es }, 'es', false>({
  legacy: false,
  locale: 'es',
  messages: { es },
  numberFormats: { es: { decimal: { style: 'decimal' }, percent: { style: 'percent' } } },
});
const scene = {
  id: 'scene-1',
  show: 'show-1',
  before: 'その',
  said: '夢',
  after: 'は？',
  translation: '¿Y ese sueño?',
  image: '/frame',
  audio: '/clip',
};
const words = Array.from({ length: 24 }, (_, i) => ({
  id: i + 1,
  word: '夢',
  reading: 'ゆめ',
  meaning: 'sueño',
  madeUp: '夢定',
  rank: 720 + 100 * i,
  scene: { ...scene, id: `scene-${i + 1}` },
}));
const pool = {
  words,
  greetings: [
    { romaji: 'arigatō', scene: { ...scene, before: 'ありがとう', said: '', after: '', translation: 'Gracias.' } },
  ],
  searches: [{ word: '夢', reading: 'ゆめ', meaning: 'dream', scenes: [scene] }],
};
const result = { known: 1462, sentences: 37, bars: [0.9, 0.7, 0.6, 0.5, 0.2, 0.1], scenes: [scene] };
const changed = {
  at: '2026-12-28T10:00:00.123456Z',
  rank: { before: null, after: 900 },
  lists: [],
  marked: [],
  turned: [],
};
const shows = Array.from({ length: 12 }, (_, i) => ({ publicId: `show-${i + 1}`, percent: 90 - i }));
let destination: string;
let deck: unknown[];
let saved: Record<string, unknown> | null;
/** That they start from nothing, as it was sent. */
let zero: Record<string, unknown> | null;
/** What counts after taking the test back, or that it cannot be. */
let left: number | Error;
const play = vi.fn();
vi.stubGlobal('useWelcome', useWelcome);
vi.stubGlobal('useFormat', useFormat);
vi.stubGlobal('useStudySourceName', useStudySourceName);
/** The shows to choose from, as a new deck in Review offers them, have their own tests. */
const showPicker = {
  props: ['has', 'isHere', 'fromZero', 'category'],
  emits: ['toggle'],
  setup: () => ({ shows }),
  template: `<div class="picker-stub" :data-category="category ?? 'all'"><button v-for="show in shows.slice(0, 3)" :key="show.publicId" type="button" :aria-pressed="has({ media: show })" @click="$emit('toggle', { media: show })">{{ show.publicId }}</button></div>`,
};
/** The ways of Anki, as Review offers them, have their own tests too. */
const ankiWays = {
  emits: ['words', 'sync', 'file'],
  template: `<div><button @click="$emit('words')">Solo traer mis palabras</button><button @click="$emit('sync')">Repasar en Nadeshiko y en Anki</button><button @click="$emit('file')">Pasarme a Nadeshiko</button></div>`,
};
const brought: string[] = [];
const ankiDecks = {
  setup: (_: unknown, { expose }: { expose: (its: object) => void }) =>
    expose({ step: 'choose', chosen: ['Core'], busy: false, bring: async () => brought.push('Core') }),
  template: '<div>Core</div>',
};
const components = {
  StudyNewAnki: ankiWays,
  StudyNewSync: ankiDecks,
  UiBaseIcon: true,
  StudySourceCover: true,
  StudyNewShows: showPicker,
  StudySegments: {
    props: ['modelValue', 'options'],
    emits: ['update:modelValue'],
    template: `<div><button v-for="option in options" :key="option.value" type="button" class="kind" @click="$emit('update:modelValue', option.value)">{{ option.label }}</button></div>`,
  },
};
vi.stubGlobal('definePageMeta', vi.fn());
vi.stubGlobal('useSeoMeta', vi.fn());
vi.stubGlobal('useRouter', () => ({
  replace: (path: string) => {
    destination = path;
  },
  push: (path: string) => {
    destination = path;
  },
}));
vi.stubGlobal('useLocalePath', () => (path: string) => `/es${path}`);
vi.stubGlobal('useI18n', () => i18n.global);
/** What the welcome tells PostHog, to know who goes on without a deck, or with another app. */
const captured: Array<[string, Record<string, unknown>]> = [];
vi.stubGlobal('usePostHog', () => ({
  capture: (event: string, properties: Record<string, unknown>) => captured.push([event, properties]),
}));
vi.stubGlobal('userStore', () => ({ userId: '12' }));
vi.stubGlobal('useSceneAudio', () => ({ stop: vi.fn(), play, preload: vi.fn(), seconds: ref(0), playing: ref(false) }));
vi.stubGlobal('useStudyWords', () => ({
  study: async (words: unknown[]) => {
    deck = words;
    return true;
  },
}));
const setComprehensionFilter = vi.fn();
/** Of the words they have, how many they are still learning, and whether some are on their way in. */
const counts = ref({ counts: { learning: 0 } });
const working = ref(false);
/** What the server counts as known after bringing them. */
let known = 1462;
vi.stubGlobal('useAnkiDoor', () => ({ path: ref('/study#anki'), isSynced: ref(false) }));
vi.stubGlobal('useVocabulary', () => ({ overview: counts, working, loadOverview: vi.fn(), setComprehensionFilter }));
vi.stubGlobal('useShowIdeas', () => ({
  ideas: ref(shows),
  percentOf: ({ percent }: (typeof shows)[number]) => percent,
  load: vi.fn(),
}));
vi.stubGlobal('useMediaName', () => ({ mediaName: ({ publicId }: (typeof shows)[number]) => publicId }));
vi.stubGlobal('useMotionPreference', () => ({ prefersReducedMotion: () => true }));
/** The deck the welcome made, and the words it put in it. */
let made: Record<string, unknown> | null;
let added: Array<{ from: unknown; deck: unknown; words: unknown[] }>;
/** Whether the words they missed cannot be added now. */
let refusesWords: boolean;
/** The deck as the server has it, and what the welcome changed in it. */
type Asked = { kind: string; kanji?: object; media?: string; list?: string };
let inDeck: { id: number; name: string; sources: Array<Record<string, unknown> & { id: number }> } | null;
let changes: string[];
const asSource = ({ kanji, media, list }: Asked) => ({ kanji, list, ...(media && { media: { publicId: media } }) });
vi.stubGlobal('$fetch', async (path: string, options: { method?: string; body: Record<string, unknown> }) => {
  if (path.endsWith('/user/study')) return { summary: { decks: inDeck ? [inDeck] : [] } };
  if (path.endsWith('/decks/7/sources')) {
    if (options.method === 'PUT') {
      changes.push(`order ${options.body.ids}`);
      return;
    }
    const ids = (options.body.sources as Asked[]).map((source) => {
      const id = 20 + changes.length;
      changes.push(`add ${source.media ?? source.list}`);
      inDeck?.sources.push({ id, ...asSource(source) });
      return id;
    });
    return { ids };
  }
  if (path.endsWith('/decks/7')) {
    changes.push(`set ${JSON.stringify(options.body)}`);
    return;
  }
  if (path.includes('/study/sources/')) {
    changes.push(`remove ${path.split('/').at(-1)}`);
    return;
  }
  if (path.endsWith('/study/decks')) {
    made = options.body;
    const sources = (made.sources as Asked[]).map((source, i) => ({ id: 10 + i, ...asSource(source) }));
    inDeck = { id: 7, name: String(made.name), sources };
    return { id: 7 };
  }
  if (path.endsWith('/study/cards')) {
    if (refusesWords) throw Error('offline');
    const { from, deck: into, words: some } = options.body as { from: unknown; deck: unknown; words: unknown[] };
    added.push({ from, deck: into, words: some });
    return { cards: [], paused: [], marks: [], deck: { id: into, name: 'deck' } };
  }
  if (path.endsWith('/brought')) return { ...result, known };
  if (path.endsWith('/test')) {
    saved = options.body;
    return { ...result, undo: changed };
  }
  if (path.endsWith('/zero')) {
    zero = options.body;
    return;
  }
  if (path.endsWith('/undo')) {
    if (left instanceof Error) throw left;
    saved = null;
    return { known: left, bars: [0.3, 0, 0, 0, 0, 0] };
  }
  return pool;
});

enableAutoUnmount(afterEach);
beforeEach(() => {
  destination = '';
  counts.value = { counts: { learning: 0 } };
  working.value = false;
  known = 1462;
  deck = [];
  saved = null;
  zero = null;
  made = null;
  added = [];
  refusesWords = false;
  inDeck = null;
  changes = [];
  captured.splice(0);
  left = 0;
  sessionStorage.clear();
  localStorage.clear();
  play.mockClear();
});

/** The page as it opens; unless told to stay on the greeting, past it to the levels. */
async function render({ greeting = false } = {}) {
  const page = mount(WelcomePage, {
    global: { plugins: [i18n], stubs: { ...components, NuxtLink: { template: '<a><slot/></a>' } } },
  });
  await flushPromises();
  const click = async (label: string) => {
    const button = page.findAll('button').find((b) => b.text().startsWith(label));
    if (!button) throw Error(`Missing button ${label}`);
    await button.trigger('click');
    await flushPromises();
  };
  // Past the greeting and the goals, to the levels, as before there were any.
  if (!greeting && page.text().includes('Te damos la bienvenida')) {
    await click('Empezar');
    await click('Prefiero no decirlo');
  }
  /** A goal, by its name: its picture comes first. */
  const pick = async (label: string) => {
    const goal = page.findAll('.goal').find((b) => b.get('.name').text().startsWith(label));
    if (!goal) throw Error(`Missing goal ${label}`);
    await goal.trigger('click');
    await flushPromises();
  };
  return { page, click, pick };
}

test('it begins with a greeting that says what the minute is for, before asking anything', async () => {
  const { page, click } = await render({ greeting: true });
  expect(page.text()).toContain('Te damos la bienvenida a Nadeshiko');
  expect(page.text()).toContain('Aprende japonés con escenas reales de anime y series.');
  expect(page.text()).not.toContain('¿Cuánto japonés sabes?');
  expect(page.find('[aria-label="Volver"]').exists()).toBe(false);
  await click('Empezar');
  expect(page.text()).toContain('¿Para qué aprendes japonés?');
  await page.get('[aria-label="Volver"]').trigger('click');
  await flushPromises();
  expect(page.text()).toContain('Te damos la bienvenida a Nadeshiko');
});

test('why they learn makes their first deck, explained before it is made, with the words they missed', async () => {
  const { page, click, pick } = await render({ greeting: true });
  await click('Empezar');
  expect(page.find('.go').attributes('disabled')).toBeDefined();
  await pick('Aprobar el JLPT');
  await pick('Por gusto');
  expect(page.findAll('[aria-pressed="true"]')).toHaveLength(2);
  await click('Continuar');
  await click('N5');
  await click('No la conozco');
  await click('Siguiente');
  await click('Saltar');
  await click('Continuar');
  expect(page.text()).toContain('Así será tu repaso');
  expect(page.text()).toContain('Rumbo al JLPT N4');
  expect(page.text()).toContain('JLPT N4');
  expect(page.text()).toContain('2000 palabras comunes');
  expect(page.text()).not.toContain('Lista de palabras');
  expect(page.text()).toContain('La palabra que fallaste en el test');
  expect(page.text()).toContain('Las palabras que ya sabes no se repasan.');
  expect(made).toBeNull();

  await click('Crear mi mazo');
  expect(made).toMatchObject({
    name: 'Rumbo al JLPT N4',
    settings: { newOrder: 'turns' },
    reader: 12,
    sources: [
      { kind: 'word_set', list: 'jlpt-n4' },
      { kind: 'word_set', list: 'common-2000' },
    ],
  });
  expect(added).toEqual([{ from: 'scene', deck: 7, words: [{ wordId: 1, reading: 'ゆめ', segment: 'scene-1' }] }]);
  expect(page.findAll('article')).toHaveLength(4);
  // Those words are in the deck already: Review only opens it.
  await click('Repasar');
  expect(deck).toEqual([]);
  expect(destination).toBe('/es/study');
});

/** What whoever cannot read yet learns first. */
const hiragana = { kind: 'kanji', kanji: expect.objectContaining({ name: 'Hiragana', unit: 'kana' }) };
const katakana = { kind: 'kanji', kanji: expect.objectContaining({ name: 'Katakana', unit: 'kana' }) };

test('anime asks what they watch, and puts the shows they choose first', async () => {
  const { page, click, pick } = await render({ greeting: true });
  await click('Empezar');
  await pick('Ver anime');
  await click('Continuar');
  expect(page.text()).toContain('¿Qué te gusta ver?');
  await click('Acción real');
  expect(page.get('.picker-stub').attributes('data-category')).toBe('JDRAMA');
  await click('show-2');
  await click('show-3');
  await click('Continuar con 2 series');
  await click('Empiezo de cero');
  await click('Continuar');
  await click('Crear mi mazo');
  expect(made?.sources).toEqual([
    hiragana,
    katakana,
    { kind: 'media', media: 'show-2' },
    { kind: 'media', media: 'show-3' },
    { kind: 'word_set', list: 'common-1000' },
  ]);
});

test('anime with no show of their own takes the easiest, and whoever starts from nothing gets the most common thousand', async () => {
  const { page, click, pick } = await render({ greeting: true });
  await click('Empezar');
  await pick('Ver anime');
  await click('Continuar');
  await click('Empezar por la más fácil para mí');
  await click('Empiezo de cero');
  await click('Continuar');
  expect(page.text()).toContain('Para ver anime');
  expect(page.text()).toContain('show-1');
  await click('Crear mi mazo');
  expect(made?.sources).toEqual([
    hiragana,
    katakana,
    { kind: 'media', media: 'show-1' },
    { kind: 'word_set', list: 'common-1000' },
  ]);
});

test('whoever begins is not asked what they study with, and finds the way out to Anki on the deck', async () => {
  const { page, click, pick } = await render({ greeting: true });
  await click('Empezar');
  await pick('Por gusto');
  await click('Continuar');
  await click('N5');
  await click('Saltar');
  await click('Continuar');
  expect(page.text()).toContain('Así será tu repaso');
  const bar = () => Number(page.get('[role="progressbar"]').attributes('aria-valuenow'));
  expect(bar()).toBe(96);
  await click('Ya estudio con Anki u otra app');
  expect(page.text()).toContain('¿Con qué estudias?');
  expect(page.text()).not.toContain('No, empiezo aquí');
  // What they answered takes them on, so the bar does not go back.
  expect(bar()).toBe(96);
  await click('Anki');
  expect(page.text()).toContain('¿Qué quieres hacer con Anki?');
  await click('Solo traer mis palabras');
  expect(page.text()).toContain('Traer de anki');
  await click('Ahora no, seguir');
  expect(made).toBeNull();
  expect(page.text()).toContain('Qué puedes hacer en Nadeshiko');
  expect(captured.find(([event]) => event === 'welcome_elsewhere')?.[1]).toEqual({
    choice: 'anki',
    level: 'n5',
    asked: false,
  });
  // Back to where they review, and from there to their deck, which is still there to make.
  await page.get('[aria-label="Volver"]').trigger('click');
  await flushPromises();
  expect(page.text()).toContain('Traer de anki');
  await page.get('[aria-label="Volver"]').trigger('click');
  await flushPromises();
  expect(page.text()).toContain('¿Qué quieres hacer con Anki?');
  await page.get('[aria-label="Volver"]').trigger('click');
  await flushPromises();
  expect(page.text()).toContain('Así será tu repaso');
  expect(bar()).toBe(96);
  await page.get('[aria-label="Volver"]').trigger('click');
  await flushPromises();
  // The arrow back does take the bar back.
  expect(bar()).toBe(92);
});

test('whoever goes on reviewing in Anki brings what they know, and is not offered a deck', async () => {
  const { page, click, pick } = await render({ greeting: true });
  await click('Empezar');
  await pick('Por gusto');
  await click('Continuar');
  await click('Empiezo de cero');
  await click('Continuar');
  await click('Ya estudio con Anki u otra app');
  await click('Anki');
  await click('Solo traer mis palabras');
  await click('Traer de anki');
  expect(page.text()).toContain('1.462 palabras en tu vocabulario');
  await click('Continuar');
  expect(page.text()).toContain('Qué puedes hacer en Nadeshiko');
  expect(made).toBeNull();
});

test('the other two ways of Anki: its decks are chosen here, and a file is brought in Review', async () => {
  const { page, click, pick } = await render({ greeting: true });
  await click('Empezar');
  await pick('Por gusto');
  await click('Continuar');
  await click('N4');
  await click('Saltar');
  await click('Continuar');
  await click('Anki');
  const back = async () => {
    await page.get('[aria-label="Volver"]').trigger('click');
    await flushPromises();
  };
  await click('Repasar en Nadeshiko y en Anki');
  expect(page.text()).toContain('Core');
  // The arrow goes back to the ways, not out of them.
  await back();
  expect(page.text()).toContain('¿Qué quieres hacer con Anki?');
  await click('Repasar en Nadeshiko y en Anki');
  await click('Añadir mazo');
  expect(brought).toEqual(['Core']);
  // They have a deck already, so they are not offered another.
  expect(made).toBeNull();
  expect(page.text()).toContain('Qué puedes hacer en Nadeshiko');
  await back();
  expect(page.text()).toContain('¿Qué quieres hacer con Anki?');
  await click('Pasarme a Nadeshiko');
  expect(destination).toBe('/es/study/import?from=anki');
});

test('with words from another app, their deck is for what they know with them', async () => {
  const { page, click, pick } = await render({ greeting: true });
  await click('Empezar');
  await pick('Por gusto');
  await click('Continuar');
  await click('Empiezo de cero');
  await click('Continuar');
  await click('Ya estudio con Anki u otra app');
  await click('Otra app');
  await click('Jiten');
  await click('Traer de jiten');
  await click('Continuar');
  expect(page.text()).toContain('Así será tu repaso');
  expect(page.text()).not.toContain('Ya estudio con Anki u otra app');
  await click('Crear mi mazo');
  // 1,462 words are N5, and they can read.
  expect(made?.sources).toEqual([{ kind: 'word_set', list: 'common-2000' }]);
});

test('what they chose is still there after bringing words from the levels, or going on without waiting', async () => {
  for (const way of ['Traer de anki', 'Sin esperar']) {
    sessionStorage.clear();
    const { page, click, pick } = await render({ greeting: true });
    await click('Empezar');
    await pick('Aprobar el JLPT');
    await click('Continuar');
    await click('Ya estudio en otro sitio');
    await click('Anki');
    await click(way);
    if (way === 'Traer de anki') await click('Continuar');
    expect(page.text()).toContain('Así será tu repaso');
    expect(page.text()).not.toContain('Hiragana');
    page.unmount();
  }
});

test('coming back from the other apps without words keeps the test', async () => {
  const { page, click, pick } = await render({ greeting: true });
  const back = async () => {
    await page.get('[aria-label="Volver"]').trigger('click');
    await flushPromises();
  };
  await click('Empezar');
  await pick('Por gusto');
  await click('Continuar');
  await click('N4');
  await click('No la conozco');
  await click('Siguiente');
  await click('Saltar');
  await click('Continuar');
  await click('Otra app');
  await click('Jiten');
  await back();
  await back();
  expect(page.text()).toContain('¿Ya estudias japonés con alguna app?');
  await click('No, empiezo aquí');
  expect(page.text()).toContain('3000 palabras comunes');
  expect(page.text()).toContain('La palabra que fallaste en el test');
  await back();
  await back();
  expect(page.text()).toContain('Conoces 1.450 palabras');
});

test('with a deck, the way on is its first review', async () => {
  const { page, click, pick } = await render({ greeting: true });
  await click('Empezar');
  await pick('Por gusto');
  await click('Continuar');
  await click('Empiezo de cero');
  await click('Continuar');
  expect(page.text()).toContain('10 tarjetas nuevas');
  await click('Crear mi mazo');
  expect(page.findAll('button').some((b) => b.text() === 'Listo')).toBe(false);
  await click('Empezar mi primer repaso');
  expect(destination).toBe('/es/study/review?deck=7');
  await click('Ahora no');
  expect(destination).toBe('/es/');
});

test('changing their answers changes the deck they made, and not what they put in it themselves', async () => {
  const { page, click, pick } = await render({ greeting: true });
  const back = async () => {
    await page.get('[aria-label="Volver"]').trigger('click');
    await flushPromises();
  };
  await click('Empezar');
  await pick('Aprobar el JLPT');
  await click('Continuar');
  await click('Empiezo de cero');
  await click('Continuar');
  await click('Crear mi mazo');
  await back();
  await click('Continuar');
  // Nothing new: it only goes on.
  expect(changes).toEqual([]);
  inDeck?.sources.push({ id: 15, list: 'core-2000' });
  await back();
  await back();
  await back();
  await back();
  expect(page.text()).toContain('¿Para qué aprendes japonés?');
  await click('Continuar');
  await click('N5');
  await click('Saltar');
  await click('Continuar');
  made = null;
  await click('Continuar');
  expect(made).toBeNull();
  // Now they can read: no hiragana, the next lists, and in turns.
  expect(changes).toEqual([
    'add jlpt-n4',
    'add common-2000',
    'remove 10',
    'remove 11',
    'remove 12',
    'remove 13',
    'order 20,21',
    'set {"name":"Rumbo al JLPT N4","settings":{"newOrder":"turns"}}',
  ]);
  expect(page.text()).toContain('Qué puedes hacer en Nadeshiko');
});

test('the words they missed go in the deck on another try, without a second deck', async () => {
  const { page, click, pick } = await render({ greeting: true });
  await click('Empezar');
  await pick('Por gusto');
  await click('Continuar');
  await click('N5');
  await click('No la conozco');
  await click('Siguiente');
  await click('Saltar');
  await click('Continuar');
  refusesWords = true;
  await click('Crear mi mazo');
  expect(page.text()).toContain('Así será tu repaso');
  refusesWords = false;
  made = null;
  await click('Continuar');
  expect(made).toBeNull();
  expect(added).toHaveLength(1);
  expect(page.text()).toContain('Qué puedes hacer en Nadeshiko');
});

test('another reason gets a deck too, of the most common words', async () => {
  const { page, click, pick } = await render({ greeting: true });
  await click('Empezar');
  await pick('Otro motivo');
  await click('Continuar');
  await click('N5');
  await click('Saltar');
  await click('Continuar');
  expect(page.text()).toContain('Mi japonés');
  await click('Crear mi mazo');
  expect(made?.sources).toEqual([{ kind: 'word_set', list: 'common-2000' }]);
});

test('a reload on the deck keeps the show it suggested', async () => {
  const before = await render({ greeting: true });
  await before.click('Empezar');
  await before.pick('Ver anime');
  await before.click('Continuar');
  await before.click('Empezar por la más fácil para mí');
  await before.click('Empiezo de cero');
  await before.click('Continuar');
  before.page.unmount();
  const { page } = await render();
  expect(page.text()).toContain('show-1');
});

test('past N5 they are asked first, and saying no leads to their deck', async () => {
  const { page, click, pick } = await render({ greeting: true });
  await click('Empezar');
  await pick('Por gusto');
  await click('Continuar');
  await click('N4');
  await click('Saltar');
  await click('Continuar');
  expect(page.text()).toContain('¿Ya estudias japonés con alguna app?');
  await click('No, empiezo aquí');
  expect(page.text()).toContain('Así será tu repaso');
  await page.get('[aria-label="Volver"]').trigger('click');
  await flushPromises();
  await click('Otra app');
  expect(page.text()).toContain('WaniKani');
  expect(captured.filter(([event]) => event === 'welcome_elsewhere').map(([, said]) => said.choice)).toEqual([
    'here',
    'other',
  ]);
});

test('without a deck, nothing is made and the cards come next', async () => {
  const { page, click, pick } = await render({ greeting: true });
  await click('Empezar');
  await pick('Por gusto');
  await click('Continuar');
  await click('Empiezo de cero');
  await click('Continuar');
  await click('Seguir sin mazo');
  expect(made).toBeNull();
  expect(captured.find(([event]) => event === 'welcome_deck_without')?.[1]).toEqual({ level: 'zero', goals: ['fun'] });
  expect(page.findAll('article')).toHaveLength(4);
});

test('not now from the greeting goes to the cards, as skipping does', async () => {
  const { page, click } = await render({ greeting: true });
  await click('Ahora no');
  expect(page.text()).toContain('Qué puedes hacer en Nadeshiko');
  expect(saved).toBeNull();
});

test('reveals a scene only after answering, with only the way on, and saves when finishing early', async () => {
  const { page, click } = await render();
  await click('N5');
  expect(page.text()).toContain('その夢は？');
  expect(page.text()).not.toContain('sueño');
  await click('No la conozco');
  expect(page.text()).toContain('ゆめ · sueño');
  expect(play).toHaveBeenCalledWith('/clip');
  expect(page.findAll('.actions button').map((b) => b.text())).toEqual(['Siguiente']);
  await click('Siguiente');
  expect(page.text()).toContain('Llevas 1.');
  expect(page.text()).not.toMatch(/Conoces \d/);
  await click('Saltar');
  expect(saved).toMatchObject({ level: 'n5', reader: 12, answers: [{ id: 1, known: false, madeUp: false }] });
  expect(page.text()).toContain('Conoces 1.450 palabras');
  await click('Deshacer');
  expect(page.text()).toContain('No contamos ninguna palabra');
  await click('Volver a contarlas');
  expect(saved?.undo).toBeUndefined();
  expect(page.text()).toContain('200 más');
  await click('Continuar');
  expect(page.findAll('article')).toHaveLength(4);
  expect(deck).toEqual([]);
  await click('Repasar');
  expect(deck).toEqual([{ wordId: 1, reading: 'ゆめ', headword: '夢', segment: 'scene-1' }]);
  expect(destination).toBe('/es/study');
  expect(setComprehensionFilter).not.toHaveBeenCalled();
  await click('Frases a tu nivel');
  expect(setComprehensionFilter).toHaveBeenCalledExactlyOnceWith(1, 'exact');
  expect(destination).toBe('/es/search');
});

test('twenty distinct questions, three invented, no invented words in reviews', async () => {
  const { page, click } = await render();
  await click('N4');
  const invented = [];
  for (let n = 0; n < 20; n++) {
    await click('No la conozco');
    if (page.text().includes('Esta no existe')) invented.push(n);
    await click('Siguiente');
  }
  expect(invented).toEqual([4, 11, 17]);
  const { answers } = saved as { answers: { id: number }[] };
  expect(new Set(answers.map((a) => a.id)).size).toBe(20);
  await click('Continuar');
  await click('Repasar');
  expect(deck).toHaveLength(17);
});
test('starting from scratch opens spoken greetings without placing a vocabulary level', async () => {
  const { page, click } = await render();
  await click('Empiezo de cero');
  expect(page.text()).toContain('arigatō');
  await click('Continuar');
  expect(page.text()).toContain('Aprende tus primeras palabras.');
  await click('Listo');
  expect({ saved, destination }).toEqual({ saved: null, destination: '/es/' });
});
test('skipping goes directly to the cards and returns to the original page', async () => {
  rememberAuthReturnTo(sessionStorage, '/es/search?q=abc', location.origin);
  const { page, click } = await render();
  await click('Saltar');
  expect(page.text()).toContain('Qué puedes hacer en Nadeshiko');
  await click('Listo');
  expect({ saved, destination }).toEqual({ saved: null, destination: '/es/search?q=abc' });
});
test('words from another app are brought without leaving, and their previous marks stay', async () => {
  const { page, click } = await render();
  await click('Ya estudio en otro sitio');
  expect(page.text()).toContain('¿Dónde estudias?');
  await click('WaniKani');
  await click('Traer de wanikani');
  expect(page.text()).toContain('1.462 palabras en tu vocabulario');
  expect(page.text()).toContain('Ya cuentan como conocidas.');
  await click('Continuar');
  await click('Repasar');
  expect({ saved, deck, destination }).toEqual({ saved: null, deck: [], destination: '/es/study' });
});

test.each([
  [1200, '1.500 palabras en tu vocabulario', '1.200 ya cuentan como conocidas. Las demás las estás aprendiendo.', true],
  [0, '300 palabras en tu vocabulario', 'Todavía las estás aprendiendo.', false],
])('the words they are still learning there are told apart: %i known', async (count, brought, told, hasChart) => {
  known = count;
  counts.value = { counts: { learning: 300 } };
  const { page, click } = await render();
  await click('Ya estudio en otro sitio');
  await click('Anki');
  await click('Traer de anki');
  expect(page.text()).toContain(brought);
  expect(page.text()).toContain(told);
  expect(page.find('.chart').exists()).toBe(hasChart);
});

test('back goes from the app to the others, and from there to the levels, but not while words are on their way', async () => {
  const { page, click } = await render();
  const back = async () => {
    await page.get('[aria-label="Volver"]').trigger('click');
    await flushPromises();
  };
  await click('Ya estudio en otro sitio');
  await click('Jiten');
  working.value = true;
  await flushPromises();
  await back();
  expect(page.text()).toContain('Traer de jiten');
  working.value = false;
  await flushPromises();
  await back();
  expect(page.text()).toContain('¿Dónde estudias?');
  await click('Anki');
  await click('Traer de anki');
  // Another app can come too.
  await back();
  expect(page.text()).toContain('¿Dónde estudias?');
  await back();
  expect(page.text()).toContain('¿Cuánto japonés sabes?');
  await click('N5');
  await click('Saltar');
  expect(page.text()).toContain('Conoces 1.450 palabras');
});

test('from the page where their Anki was connected, it goes on with Anki, and they do not have to wait for it', async () => {
  window.location.hash = '#anki';
  const { page, click } = await render();
  window.location.hash = '';
  expect(page.text()).toContain('Traer de anki');
  await click('Sin esperar');
  expect(page.text()).toContain('Qué puedes hacer en Nadeshiko');
});

test.each([
  ['Anki', 'anki', '/es/study#anki'],
  ['Jiten', 'jiten', '/es/study/import?from=jiten'],
  ['WaniKani', 'wanikani', null],
])('only words come from %s, and the reviews are brought apart', async (name, app, path) => {
  const { page, click } = await render();
  await click('Ya estudio en otro sitio');
  expect(page.text()).toContain('Tus repasos siguen allí.');
  await click(name);
  await click(`Traer de ${app}`);
  if (path) await click('Traer también mis repasos');
  else expect(page.text()).not.toContain('repasos');
  expect(destination).toBe(path ?? '');
});

test('a reload stays in the app they had chosen', async () => {
  const before = await render();
  await before.click('Ya estudio en otro sitio');
  await before.click('jpdb');
  before.page.unmount();
  expect((await render()).page.text()).toContain('Traer de jpdb');
});

test('a reload goes on with the same word, and coming back from a card finds the others', async () => {
  const before = await render();
  await before.click('N5');
  await before.click('La conozco');
  await before.click('Siguiente');
  await before.click('No la conozco');
  before.page.unmount();

  const { page, click } = await render();
  expect(page.text()).toContain('Llevas 1.');
  expect(page.findAll('.actions button').map((b) => b.text())).toEqual(['Siguiente']);
  await click('Siguiente');
  await click('Saltar');
  expect(saved?.answers).toHaveLength(2);
  await click('Continuar');
  await click('Buscar');
  expect(destination).toBe('/es/search');
  page.unmount();

  const again = await render();
  expect(again.page.findAll('article')).toHaveLength(4);
  await again.click('Listo');
  again.page.unmount();
  expect((await render()).page.text()).toContain('¿Cuánto japonés sabes?');
});

test('says what still counts after undoing, and what the last test changed goes with the next one', async () => {
  left = 2515;
  const first = await render();
  await first.click('N5');
  await first.click('Saltar');
  await first.click('Deshacer');
  expect(first.page.text()).toContain('Sigues con tus 2.515 palabras de antes');
  expect(first.page.text()).not.toContain('No contamos ninguna palabra');
  await first.click('Volver a contarlas');
  left = 1;
  await first.click('Deshacer');
  expect(first.page.text()).toContain('Sigues con tu 1 palabra de antes');
  await first.click('Volver a contarlas');
  await first.click('Continuar');
  await first.click('Listo');
  first.page.unmount();

  const { click } = await render();
  await click('N4');
  await click('Saltar');
  expect(saved).toMatchObject({ level: 'n4', undo: changed });
});

test('starting from nothing is kept, and takes back what the last test changed', async () => {
  const first = await render();
  await first.click('Empiezo de cero');
  expect(zero).toEqual({ reader: 12, undo: undefined });
  first.page.unmount();
  sessionStorage.clear();

  const { page, click } = await render();
  await click('N5');
  await click('Saltar');
  await click('Continuar');
  await click('Listo');
  page.unmount();
  await (await render()).click('Empiezo de cero');
  expect(zero).toEqual({ reader: 12, undo: changed });
});

test('going back from the result works even when it cannot be undone', async () => {
  left = Error('offline');
  const { page, click } = await render();
  await click('N5');
  await click('La conozco');
  await click('Saltar');
  await page.get('[aria-label="Volver"]').trigger('click');
  await flushPromises();
  expect(page.text()).toContain('¿Conoces esta palabra?');
  await click('Siguiente');
  await click('Saltar');
  expect(saved?.undo).toEqual(changed);
});

test('the keyboard goes on from the next button', async () => {
  const page = mount(WelcomePage, {
    attachTo: document.body,
    global: { plugins: [i18n], stubs: { ...components, NuxtLink: true } },
  });
  await flushPromises();
  await page.get('.hello .start').trigger('click');
  await flushPromises();
  expect(document.activeElement?.textContent).toBe('¿Para qué aprendes japonés?');
  await page.get('.goals-step .none').trigger('click');
  await flushPromises();
  expect(document.activeElement?.textContent).toBe('¿Cuánto japonés sabes?');
  await page.findAll('.levels button')[1]?.trigger('click');
  await flushPromises();
  expect(document.activeElement?.tagName).toBe('ARTICLE');
  await page.get('.yes').trigger('click');
  await flushPromises();
  expect(document.activeElement?.textContent?.trim()).toBe('Siguiente');
});
