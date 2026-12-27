// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from 'vitest';
import { reactive, type Ref, ref } from 'vue';
import { ankiAddonServer, ankiLink } from '../../test/anki-addon-server';
import { fetchFrom } from '../../test/fetch-from';
import { exportedCard, ownScene, scene, settings } from '../../test/study-fixtures';
import { useAnkiAddon } from './useAnkiAddon';
import { useAnkiOwn } from './useAnkiOwn';
import { useNadeshikoNotes } from './useNadeshikoNotes';
import { useStudyFace } from './useStudyFace';

vi.mock('~/utils/posthogClient', () => ({ posthog: { capture: () => {} } }));
const handleApiError = vi.fn();
vi.mock('~/utils/apiError', async (original) => ({
  ...(await original<typeof import('~/utils/apiError')>()),
  handleApiError: (...given: unknown[]) => handleApiError(...given),
}));
const account = reactive({ userId: '7', isLoggedIn: true, preferences: {} });
const states = new Map<string, Ref>();
vi.stubGlobal('userStore', () => account);
vi.stubGlobal('useNadeshikoSdk', () => ({}));
vi.stubGlobal('useRuntimeConfig', () => ({ public: { ankiAddon: '1' } }));
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) states.set(key, ref(init()));
  return states.get(key);
});
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key, locale: ref('en') }));
vi.stubGlobal('useMediaName', () => ({ mediaName: (media: { nameEn: string }) => media.nameEn }));
vi.stubGlobal('useTranslationVisibility', () => ({ englishMode: ref('show'), spanishMode: ref('show') }));
vi.stubGlobal('useTranslationLanguages', () => ({ languages: ref(['EN']), dictionaryGlossLanguages: ref(['en']) }));
vi.stubGlobal('useHiraganaVisibility', () => ({ furiganaMode: ref('show') }));
vi.stubGlobal('useContentRating', () => ({ shouldBlur: () => false }));
vi.stubGlobal('useStudyFace', useStudyFace);
vi.stubGlobal('useNadeshikoNotes', useNadeshikoNotes);
vi.stubGlobal('useAnkiAddon', useAnkiAddon);

let server: ReturnType<typeof ankiAddonServer>;
const sent = () =>
  server.seen
    .filter(({ path }) => path === 'own/notes')
    .flatMap(({ body }) => (body as { notes: Array<Record<string, object>> }).notes);
beforeEach(() => {
  states.clear();
  handleApiError.mockReset();
  server = ankiAddonServer([ankiLink()]);
  server.own = { on: true, there: 0, waiting: 0, lacking: 2 };
  vi.stubGlobal('$fetch', fetchFrom(server));
});
const card = (key: string, content: object) => {
  const made = exportedCard({ key });
  return { ...made, content: { ...made.content, ...content } };
};

test('each word goes as a note, with our files by their address and the reader’s own by their name', async () => {
  server.ownPages = [
    { cards: [card('1:ねこ:reading', { scene: scene('abc') })], next: '1', settings: settings() },
    {
      cards: [card('2:いぬ:reading', { own: { ...ownScene(), picture: '/d/pass/p1.webp', sound: null } })],
      next: null,
      settings: settings(),
    },
  ];
  await useAnkiOwn().keepUp();
  const [first, second] = sent();
  expect(first).toMatchObject({ key: '1:ねこ:reading', tags: ['nadeshiko'], fields: { Word: expect.any(String) } });
  expect(first?.media).toContainEqual({ name: 'abc.webp', url: expect.stringMatching(/^https:/) });
  expect(second?.media).toContainEqual({ name: 'p1.webp' });
  expect(Object.values(first?.fields ?? {})).not.toContain('');
});

test('two places that ask at once make them once, and nothing is asked when none is missing', async () => {
  server.ownPages = [
    { cards: [card('1:ねこ:reading', {}), card('2:いぬ:reading', {})], next: null, settings: settings() },
  ];
  await Promise.all([useAnkiOwn().keepUp(), useAnkiOwn().keepUp()]);
  expect(sent()).toHaveLength(2);
  server.seen.length = 0;
  await useAnkiOwn().keepUp();
  expect(server.seen.map(({ path }) => path)).toEqual(['own']);
});

test.each([
  ['0.9.0', true],
  ['1.0.0', false],
  ['1.10.1', false],
  ['2.0.0', false],
])('the add-on %s has to be updated: %s', async (addon, old) => {
  server.links = [ankiLink({ about: { anki: '26.11', addon, system: 'Linux' } })];
  await useAnkiAddon().load();
  expect(useAnkiOwn().isTooOld.value).toBe(old);
});

test('a failure is said without a word on the page, and the next visit goes on', async () => {
  server.fails = (_method, path) => (path === 'own/cards' ? 500 : undefined);
  await useAnkiOwn().keepUp();
  expect(handleApiError).toHaveBeenCalledWith('anki-own:notes-failed', expect.anything(), { toastKey: false });
  server.fails = () => undefined;
  server.ownPages = [{ cards: [card('1:ねこ:reading', {})], next: null, settings: settings() }];
  await useAnkiOwn().keepUp();
  expect(sent()).toHaveLength(1);
});
