import { cardTemplatePath } from '#shared/utils/cardTemplates';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { effectScope, ref } from 'vue';
import { scene, studyCard } from '../../test/study-fixtures';
import type { CardTemplate } from '~/utils/studyTemplate';
import { useCardTemplates } from './useCardTemplates';
import { useIsDark } from './useIsDark';
import { useStudyFace } from './useStudyFace';

const english = ref('show');
const spanish = ref('show');
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key, locale: ref('es') }));
vi.stubGlobal('useMediaName', () => ({ mediaName: () => 'Bread & Co' }));
vi.stubGlobal('useTranslationVisibility', () => ({ englishMode: english, spanishMode: spanish }));
vi.stubGlobal('useTranslationLanguages', () => ({
  languages: ref(['ES', 'EN']),
  dictionaryGlossLanguages: ref(['es', 'en']),
}));
vi.stubGlobal('useContentRating', () => ({ shouldBlur: (rating: string) => rating === 'QUESTIONABLE' }));

beforeEach(() => {
  english.value = 'show';
  spanish.value = 'show';
  vi.stubGlobal('window', { location: { origin: 'https://nadeshiko.test' } });
});

describe('how a reader wants their cards', () => {
  test('has the languages they read, without the ones they hid, covered as they cover them on the site', () => {
    english.value = 'spoiler';
    expect(useStudyFace().faceContext(false).translations).toEqual([
      { language: 'ES', covered: false },
      { language: 'EN', covered: true },
    ]);
    spanish.value = 'hidden';
    english.value = 'show';
    expect(useStudyFace().faceContext(true)).toMatchObject({
      translations: [{ language: 'EN', covered: true }],
      origin: 'https://nadeshiko.test',
    });
  });

  test('marks the scenes whose picture they want covered', () => {
    const { cardTags } = useStudyFace();
    expect(cardTags(studyCard())).toEqual(['nadeshiko']);
    expect(cardTags({ scene: scene('a', { contentRating: 'QUESTIONABLE' }) })).toEqual(['nadeshiko', 'NSFW']);
    expect(cardTags({ scene: null })).toEqual(['nadeshiko']);
  });
});

describe('the community templates', () => {
  const at = (cardOrigin: string) => vi.stubGlobal('useRuntimeConfig', () => ({ public: { cardOrigin } }));

  test('are offered where they have a host of their own', () => {
    at('');
    expect(useCardTemplates().offered).toEqual([]);
    expect(useCardTemplates().templateOf('kiku')).toBeNull();
    at('https://cards.test');
    const { offered, templateOf } = useCardTemplates();
    expect(offered).toEqual(['kiku', 'lapis', 'senren']);
    // Ours, one that is not here any more, and none chosen yet.
    expect(['kiku', 'nadeshiko', 'gone', undefined].map(templateOf)).toEqual(['kiku', null, null, null]);
  });

  test('come once each, and a failure is not kept', async () => {
    at('https://cards.test');
    const asked: string[] = [];
    let up = false;
    vi.stubGlobal('$fetch', async (url: string) => {
      asked.push(url);
      if (!up) throw new Error('down');
      return { name: url } as unknown as CardTemplate;
    });
    const { load } = useCardTemplates();
    await expect(load('lapis')).rejects.toThrow('down');
    up = true;
    await Promise.all([load('lapis'), useCardTemplates().load('lapis')]);
    await load('lapis', true);
    const lapis = `https://cards.test${cardTemplatePath('lapis')}`;
    expect(asked).toEqual([`${lapis}site.json`, `${lapis}site.json`, `${lapis}note-type.json`]);
  });
});

describe('whether the site is dark', () => {
  const theme = ref('dark');
  vi.stubGlobal('useThemePreference', () => ({ attribute: theme }));

  test('is the reader’s choice, or their device’s when they leave it to it', () => {
    let change = () => {};
    const device = {
      matches: false,
      addEventListener: (_: string, listener: () => void) => {
        change = listener;
      },
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal('window', { matchMedia: () => device });
    vi.stubGlobal('onMounted', (run: () => void) => run());
    const gone: Array<() => void> = [];
    vi.stubGlobal('onBeforeUnmount', (run: () => void) => gone.push(run));

    const scope = effectScope();
    const dark = scope.run(() => useIsDark());
    expect(dark?.value).toBe(true);
    theme.value = 'light';
    expect(dark?.value).toBe(false);
    theme.value = 'system';
    expect(dark?.value).toBe(false);
    device.matches = true;
    change();
    expect(dark?.value).toBe(true);
    for (const run of gone) run();
    expect(device.removeEventListener).toHaveBeenCalledWith('change', change);
    scope.stop();
  });
});
