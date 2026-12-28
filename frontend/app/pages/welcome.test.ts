// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import { createI18n } from 'vue-i18n';
import es from '../../i18n/locales/es.json';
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
const i18n = createI18n<{ message: typeof es }, 'es', false>({ legacy: false, locale: 'es', messages: { es } });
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
  searches: [{ word: '夢', scenes: [scene] }],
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
/** What counts after taking the test back, or that it cannot be. */
let left: number | Error;
const play = vi.fn();
vi.stubGlobal('useWelcome', useWelcome);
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
vi.stubGlobal('usePostHog', () => undefined);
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
vi.stubGlobal('useAnkiDoor', () => ({ path: ref('/study#anki') }));
vi.stubGlobal('useVocabulary', () => ({ overview: counts, working, loadOverview: vi.fn(), setComprehensionFilter }));
vi.stubGlobal('useShowIdeas', () => ({
  ideas: ref(shows),
  percentOf: ({ percent }: (typeof shows)[number]) => percent,
  load: vi.fn(),
}));
vi.stubGlobal('useMediaName', () => ({ mediaName: ({ publicId }: (typeof shows)[number]) => publicId }));
vi.stubGlobal('useMotionPreference', () => ({ prefersReducedMotion: () => true }));
vi.stubGlobal('$fetch', async (path: string, options: { body: Record<string, unknown> }) => {
  if (path.endsWith('/brought')) return { ...result, known };
  if (path.endsWith('/test')) {
    saved = options.body;
    return { ...result, undo: changed };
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
  left = 0;
  sessionStorage.clear();
  localStorage.clear();
  play.mockClear();
});

async function render() {
  const page = mount(WelcomePage, {
    global: { plugins: [i18n], stubs: { UiBaseIcon: true, NuxtLink: { template: '<a><slot/></a>' } } },
  });
  await flushPromises();
  const click = async (label: string) => {
    const button = page.findAll('button').find((b) => b.text().startsWith(label));
    if (!button) throw Error(`Missing button ${label}`);
    await button.trigger('click');
    await flushPromises();
  };
  return { page, click };
}

test('reveals a scene only after answering and saves a correction when finishing early', async () => {
  const { page, click } = await render();
  await click('N5');
  expect(page.text()).toContain('その夢は？');
  expect(page.text()).not.toContain('sueño');
  await click('La conozco');
  expect(page.text()).toContain('ゆめ · sueño');
  expect(play).toHaveBeenCalledWith('/clip');
  await click('No la conocía');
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
  expect(page.text()).toContain('Sí la conocía');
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
    global: { plugins: [i18n], stubs: { UiBaseIcon: true, NuxtLink: true } },
  });
  await flushPromises();
  await page.findAll('.levels button')[1]?.trigger('click');
  await flushPromises();
  expect(document.activeElement?.tagName).toBe('ARTICLE');
  await page.get('.yes').trigger('click');
  await flushPromises();
  expect(document.activeElement?.textContent?.trim()).toBe('Siguiente');
});
