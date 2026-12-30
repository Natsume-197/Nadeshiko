// @vitest-environment happy-dom
import type { ImportedCard } from '@brigadasos/nadeshiko-shared/studyImport';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import { createI18n } from 'vue-i18n';
import es from '../../../i18n/locales/es.json';
import { importedByNuxt, studyComponents, studyStubs } from '../../../test/study-components';
import * as filePick from '~/composables/useFilePick';
import { AnkiRefusedError } from '~/utils/studyImport/ankiRefusal';
import { chunkOf, UnusableFileError } from '~/utils/studyImport/cards';
import type { OtherApp } from '~/utils/studyImport/reading';
import type { WordApp } from '~/utils/welcome';
import WelcomeImport from './Import.vue';

const opening = vi.hoisted(() => ({ file: vi.fn(), live: vi.fn(), allowed: vi.fn() }));
vi.mock('~/utils/studyImport/reading', () => ({ openFile: opening.file, openLiveAnki: opening.live }));
vi.mock('~/composables/useOpenAnki', () => ({ useOpenAnki: () => opening.allowed }));

const i18n = createI18n<{ message: typeof es }, 'es', false>({ legacy: false, locale: 'es', messages: { es } });
importedByNuxt(filePick);
vi.stubGlobal('useI18n', () => i18n.global);
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('useFormat', () => ({ formatNumber: String, formatPercent: (share: number) => `${share * 100} %` }));
const onComputer = ref(true);
vi.stubGlobal('useCanAskAnki', () => onComputer);
/** Our add-on has its own tests. */
vi.mock('~/components/welcome/AnkiAddon.vue', () => ({
  default: { emits: ['brought', 'skip'], template: `<button @click="$emit('brought')">Con el complemento</button>` },
}));
const addon = { place: '', isLinked: ref(false), ensure: vi.fn() };
vi.stubGlobal('useAnkiAddon', () => addon);
vi.stubGlobal('ankiStore', () => ({ activeProfile: { serverAddress: 'http://127.0.0.1:8765' } }));
const working = ref(false);
const ankiProgress = ref<{ phase: string; done: number; total: number } | null>(null);
const FOUND = { matched: 2, ambiguous: 0, unmatched: 0 };
const vocabulary = {
  importJitenFile: vi.fn(),
  importJpdb: vi.fn(),
  importWaniKani: vi.fn(),
  importFromAnkiConnect: vi.fn(),
  importAnkiFile: vi.fn(),
};
vi.stubGlobal('useVocabulary', () => ({ ...vocabulary, working, ankiProgress }));

enableAutoUnmount(afterEach);
beforeEach(() => {
  vi.clearAllMocks();
  onComputer.value = true;
  addon.place = '1234567890';
  addon.isLinked.value = false;
  working.value = false;
  ankiProgress.value = null;
  for (const bring of Object.values(vocabulary)) bring.mockResolvedValue(FOUND);
  opening.allowed.mockResolvedValue('ask');
});

const FIELDS = [
  { name: 'Word', examples: ['猫'] },
  { name: 'Sentence', examples: ['猫がいる'] },
];
const DECKS = [
  { id: '1', name: 'Mining', kinds: [{ kind: 'a', notes: 3, fresh: 1, cards: 3, freshCards: 1 }] },
  { id: '2', name: 'Kanji', kinds: [{ kind: 'b', notes: 5, fresh: 5, cards: 5, freshCards: 5 }] },
];
const CARDS: ImportedCard[] = [
  { word: '猫', reading: 'ねこ', state: 'review', days: 40, reviews: [[1, 3, 0, 40]] },
  { word: '犬', state: 'learning', paused: true },
];
function from(source: OtherApp['source'], decks = DECKS): OtherApp {
  const overview = {
    decks,
    kinds: [
      {
        id: 'a',
        name: 'Lapis',
        fields: FIELDS,
        guess: 'Word',
        texts: [{ name: 'Meaning', examples: ['gato'] }],
        meaning: 'Meaning',
      },
      { id: 'b', name: 'Kanji', fields: FIELDS, guess: null, texts: [], meaning: null },
    ],
    noHistory: false,
    noMedia: true,
  };
  return {
    source,
    overview: source === 'anki' ? overview : null,
    read: vi.fn(async () => ({ cards: CARDS.length, answers: 1, settings: null, left: {} })),
    // One card in each request.
    chunk: vi.fn(async (at) => chunkOf({ cards: CARDS.slice(0, at + 1) }, at)),
    files: null,
    close: vi.fn(),
  };
}

function render(app: WordApp) {
  const page = mount(WelcomeImport, {
    props: { app, busy: false },
    attachTo: document.body,
    global: { plugins: [i18n], components: studyComponents, stubs: studyStubs },
  });
  const click = async (label: string) => {
    const button = page.findAll('button').find((one) => one.text().startsWith(label));
    if (!button) throw Error(`Missing button ${label}`);
    await button.trigger('click');
    await flushPromises();
  };
  const give = async () => {
    const input = page.get('input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [new File(['x'], 'file')], configurable: true });
    await input.trigger('change');
    await flushPromises();
  };
  const ways = () => page.findAll('.ways b').map((one) => one.text());
  const by = async (way: string) => {
    await page.get(`input[value="${way}"]`).setValue();
    await flushPromises();
  };
  return { page, click, give, ways, by };
}

test('a file from Anki: its decks, and then the words that have been studied', async () => {
  const app = from('anki');
  opening.file.mockResolvedValue(app);
  const { page, click, give } = render('anki');
  expect(page.text()).toContain('Marca «Incluir información de programación».');
  await give();
  expect(page.text()).toContain('3 palabras, 2 con repasos');
  expect(page.text()).not.toContain('Palabras que aún no has estudiado');
  expect(page.text()).not.toContain('no trae las imágenes');
  expect(page.text()).not.toContain('significado');
  expect(document.activeElement?.tagName).toBe('H1');
  await click('Seguir con 2 palabras');
  expect(app.read).toHaveBeenCalledWith(
    { decks: ['1'], asInAnki: false, fields: { a: 'Word' }, meanings: {}, fresh: false },
    expect.anything(),
  );
  expect(vocabulary.importAnkiFile).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({ rawWord: '猫', rawReading: 'ねこ', intervalDays: 40, reps: 1, suspended: false }),
    expect.objectContaining({ rawWord: '犬', intervalDays: 0, reps: 1, suspended: true }),
  ]);
  expect(page.emitted('brought')).toHaveLength(1);
});

test('Anki comes in three ways, and the other apps in one', async () => {
  const { page, ways, by, click } = render('anki');
  expect(ways()).toEqual(['Un archivo', 'AnkiConnect', 'Nuestro complemento']);
  expect(page.find('input[type="file"]').exists()).toBe(true);
  await by('connect');
  expect(page.find('input[type="file"]').exists()).toBe(false);
  expect(page.text()).toContain('Abre Anki en este ordenador.');
  await by('addon');
  await click('Con el complemento');
  expect(page.emitted('brought')).toHaveLength(1);
  for (const app of ['wanikani', 'jpdb', 'jiten'] as const) expect(render(app).ways()).toEqual([]);
});

test('only the ways that work here are offered', async () => {
  onComputer.value = false;
  expect(render('anki').ways()).toEqual(['Un archivo', 'Nuestro complemento']);
  // Nobody is told to install an add-on that cannot be had yet.
  addon.place = '';
  expect(render('anki').ways()).toEqual([]);
  // Whoever has it connected goes straight to it.
  addon.isLinked.value = true;
  const { page, ways } = render('anki');
  expect(ways()).toEqual(['Un archivo', 'Nuestro complemento']);
  expect(page.text()).toContain('Con el complemento');
});

test('the Anki open on this computer, without a file', async () => {
  const live = from('anki');
  opening.live.mockResolvedValue(live);
  const { page, click, by } = render('anki');
  await by('connect');
  await click('Leer desde Anki');
  await click('Seguir con 2 palabras');
  expect(vocabulary.importFromAnkiConnect).toHaveBeenCalledExactlyOnceWith({
    serverAddress: 'http://127.0.0.1:8765',
    decksQuery: 'deck:"Mining" -is:new -is:suspended',
    wordField: 'Word',
    wordFields: { a: 'Word' },
    matureIntervalDays: 21,
  });
  expect(page.emitted('brought')).toHaveLength(1);
});

test('says what to do when Anki does not answer, and a file is one press away', async () => {
  opening.allowed.mockRejectedValue(new AnkiRefusedError('unreachable'));
  const { page, click, by } = render('anki');
  await by('connect');
  await click('Leer desde Anki');
  const alert = page.get('[role="alert"]');
  expect(alert.text()).toContain('Abre Anki en este ordenador.');
  await alert.get('button').trigger('click');
  await flushPromises();
  expect(page.find('input[type="file"]').exists()).toBe(true);
  expect(page.find('[role="alert"]').exists()).toBe(false);
});

test.each([
  ['jiten', 'importJitenFile'],
  ['jpdb', 'importJpdb'],
] as const)('a file from %s is known by what it has, wherever it is given', async (source, importer) => {
  const app = from(source);
  opening.file.mockResolvedValue(app);
  const { page, give } = render('anki');
  await give();
  expect(vocabulary[importer]).toHaveBeenCalledOnce();
  expect(app.close).toHaveBeenCalled();
  expect(page.emitted('brought')).toHaveLength(1);
});

test('a copy of Jiten without the words is enough', async () => {
  opening.file.mockRejectedValue(new UnusableFileError('noReadings'));
  const { page, give } = render('jiten');
  await give();
  expect(vocabulary.importJitenFile).toHaveBeenCalledOnce();
  expect(page.find('[role="alert"]').exists()).toBe(false);
});

test.each<[string, () => void, string]>([
  [
    'a file of something else',
    () => opening.file.mockRejectedValue(new UnusableFileError('unknown')),
    'no lo conocemos',
  ],
  ['our own backup', () => opening.file.mockResolvedValue(from('nadeshiko')), 'no lo conocemos'],
  [
    'an Anki where nothing was studied',
    () => opening.file.mockResolvedValue(from('anki', DECKS.slice(1))),
    'no hay palabras estudiadas',
  ],
  [
    'words that the dictionary does not have',
    () => {
      opening.file.mockResolvedValue(from('jiten'));
      vocabulary.importJitenFile.mockResolvedValue({ matched: 0 });
    },
    'No se encontraron palabras',
  ],
])('%s: says so, and another file can be given', async (_, prepare, told) => {
  prepare();
  const { page, give } = render('jiten');
  await give();
  expect(page.get('[role="alert"]').text()).toContain(told);
  expect(page.emitted('brought')).toBeUndefined();
  opening.file.mockResolvedValue(from('jpdb'));
  await give();
  expect(page.emitted('brought')).toHaveLength(1);
});

test.each([
  ['wanikani', 'importWaniKani', { apiKey: 'test-key', minKnownStage: 5, includeLearning: true }],
  ['jpdb', 'importJpdb', { apiKey: 'test-key' }],
] as const)('%s: with a key, that can be put right when it does not work', async (app, importer, sent) => {
  vocabulary[importer].mockResolvedValueOnce(null);
  const { page } = render(app);
  const button = page.get('button[type="submit"]');
  expect(button.attributes('disabled')).toBeDefined();
  await page.get('input[type="password"]').setValue(' test-key ');
  await page.get('form').trigger('submit');
  await flushPromises();
  expect(vocabulary[importer]).toHaveBeenLastCalledWith(sent, false);
  expect(page.get('[role="alert"]').text()).toContain('Comprueba la clave');
  await page.get('form').trigger('submit');
  await flushPromises();
  expect(page.emitted('brought')).toHaveLength(1);
});

test('tells how it goes', async () => {
  const { page } = render('anki');
  working.value = true;
  ankiProgress.value = { phase: 'uploading', done: 500, total: 1000 };
  await flushPromises();
  expect(page.get('progress').attributes('aria-label')).toBe('Enviando tus palabras');
  expect(page.text()).toContain('50 %');
});

test('a file that opens after they have gone back is closed', async () => {
  let open = (_: OtherApp) => {};
  opening.file.mockReturnValue(new Promise<OtherApp>((resolve) => (open = resolve)));
  const { page, give } = render('jpdb');
  await give();
  page.unmount();
  const app = from('jpdb');
  open(app);
  await flushPromises();
  expect(app.close).toHaveBeenCalled();
  expect(vocabulary.importJpdb).not.toHaveBeenCalled();
});
