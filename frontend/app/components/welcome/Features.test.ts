// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { Welcome } from '@brigadasos/nadeshiko-shared/welcomeApi';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import { createI18n } from 'vue-i18n';
import es from '../../../i18n/locales/es.json';
import Features from './Features.vue';

const i18n = createI18n<{ message: typeof es }, 'es', false>({ legacy: false, locale: 'es', messages: { es } });
const word = (text: string, rank: number) => ({
  id: rank,
  word: text,
  reading: `よみ${rank}`,
  meaning: `significado ${rank}`,
  rank,
  scene: {
    id: `scene-${rank}`,
    show: 'show',
    before: 'ね、',
    said: text,
    after: '！',
    translation: 'traducción',
    image: '/image',
    audio: `/audio-${rank}`,
  },
});
const words = [word('老舗', 10_000), word('川', 400), word('約束', 600), word('給料', 4_000), word('書く', 200)];
const pool: Welcome = {
  words,
  greetings: [],
  searches: [
    { word: '約束', reading: 'やくそく', meaning: 'promise', scenes: words.slice(0, 2).map(({ scene }) => scene) },
  ],
};
const shows = Array.from({ length: 18 }, (_, i) => ({ publicId: `obra ${i + 1}`, percent: 90 - i }));

vi.stubGlobal('useI18n', () => i18n.global);
vi.stubGlobal('useMotionPreference', () => ({ prefersReducedMotion: () => false }));
vi.stubGlobal('useMediaName', () => ({ mediaName: ({ publicId }: (typeof shows)[number]) => publicId }));
vi.stubGlobal('useShowIdeas', () => ({
  ideas: ref(shows),
  percentOf: ({ percent }: (typeof shows)[number]) => percent,
  load: vi.fn(),
}));

enableAutoUnmount(afterEach);
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function render(props: Partial<InstanceType<typeof Features>['$props']> = {}) {
  const page = mount(Features, {
    props: { pool, missed: [], zero: false, known: 0, busy: false, ...props },
    global: { plugins: [i18n], stubs: { UiBaseIcon: true } },
  });
  return { page, card: (name: string) => page.get(`article.${name}`) };
}
const press = async (within: ReturnType<ReturnType<typeof render>['card']>, label: string) => {
  const button = within.findAll('button').find((one) => one.text().startsWith(label));
  if (!button) throw Error(`Missing button ${label}`);
  await button.trigger('click');
};

test('the review asks before it shows the answer, with the words they missed first', async () => {
  const missed = [word('番組', 1_376)];
  const { page, card } = render({ missed, known: 450 });
  const study = card('study');
  expect(study.text()).toContain('Aprende las que no conocías:');
  expect(study.get('.words').text()).toBe('番組');
  expect(study.text()).toContain('significado 1376');
  await press(study, 'La sabía');
  // Then the next one at their level.
  expect(study.text()).toContain('Palabra nueva');
  expect(study.text()).toContain('約束');
  expect(study.text()).not.toContain('significado');
  expect(study.text()).not.toContain('La sabía');
  await press(study, 'Ver respuesta');
  expect(study.text()).toContain('significado 600');
  expect(page.emitted('play')).toEqual([['/audio-600']]);
});

test('a search says what the word means, and then who says it', () => {
  const search = render().card('search');
  expect(search.text()).toContain('verás qué significa');
  expect(search.get('.entry').text()).toBe('約束 やくそくpromise');
  expect(search.findAll('.found')).toHaveLength(2);
});

test('the catalog goes from the show they follow best, and without a count says no percentage', async () => {
  const media = render({ known: 2500 }).card('media');
  expect(media.text()).toContain('Con tus 2.500 palabras');
  expect(media.findAll('.percent').map((one) => one.text())).toEqual(['90%', '89%', '88%', '87%', '86%', '85%']);
  expect(media.findAll('.dots button')).toHaveLength(3);
  const easy = render({ zero: true }).card('media');
  expect(easy.text()).toContain('Empieza por las obras más fáciles.');
  expect(easy.text()).toContain('obra 1');
  expect(easy.findAll('.percent')).toHaveLength(0);
});

test('without the words, the cards still open their page', async () => {
  const { page, card } = render({ pool: undefined });
  expect(card('study').findAll('.waiting')).toHaveLength(1);
  await card('study').get('.heading').trigger('click');
  await flushPromises();
  expect(page.emitted('open')).toEqual([['study', '/study']]);
});

test('the rest is a list, and each opens its page', async () => {
  const { page } = render({ known: 450 });
  expect(page.findAll('article')).toHaveLength(4);
  expect(page.findAll('.others section').map((box) => box.findAll('.row').length)).toEqual([3, 3, 3, 3]);
  const rows = page.findAll('.others button');
  for (const row of rows) await row.trigger('click');
  expect(Object.fromEntries(rows.map((row, i) => [row.get('b').text(), page.emitted('open')?.[i]?.[1]]))).toEqual({
    'Frases a tu nivel': '/search',
    Colecciones: '/tools/collections',
    'Obras por dificultad': '/media?sort=EASIEST',
    Cobertura: '/media?sort=COVERAGE',
    Kanji: '/kanji?view=progress',
    'Conectar Anki': '/tools/anki',
    'Trae tus tarjetas': '/study/import',
    'Salud de tarjetas': '/tools/card-health',
    'Tu lista de anime': '/user/connections',
    'Pedir un título': '/requests',
    Diccionarios: '/tools/dictionaries',
  });
  const bot = page.get('.others a');
  expect(bot.text()).toContain('Bot de Discord');
  expect(bot.attributes()).toMatchObject({ href: expect.stringContaining('https://discord.com/'), target: '_blank' });
});

test('without words, the sentences at their level start by saying which ones they know', () => {
  const { page } = render({ zero: true });
  page.get('.others button').trigger('click');
  expect(page.emitted('open')).toEqual([['atLevel', '/tools/vocabulary?from=smart_search']]);
});
