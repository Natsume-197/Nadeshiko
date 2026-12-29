// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { studyI18n } from '../../../test/study-i18n';
import { useNewDeck } from '~/composables/useNewDeck';
import type { SentenceWord } from '~/utils/study';
import SentencePicker from './SentencePicker.vue';
import SourceButton from './SourceButton.vue';
import WatchedButton from './WatchedButton.vue';

const studied: unknown[] = [];
/** Whether what they press can be done. */
let accepts = true;
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useNewDeck', useNewDeck);
vi.stubGlobal('useStudyPicking', () => useState('nd-study-picking', () => null));
vi.stubGlobal('useStudyWords', () => ({
  signedIn: () => accepts,
  study: async (...args: unknown[]) => {
    studied.push(args);
    return accepts;
  },
  watchEpisode: async (...args: unknown[]) => {
    studied.push(args);
    return accepts;
  },
}));
vi.mock('~/utils/apiError', () => ({ handleApiError: vi.fn() }));

const global = {
  stubs: {
    UiBaseIcon: true,
    CommonBaseModal: { props: ['open'], template: '<div v-if="open" role="dialog"><slot /></div>' },
  },
};

beforeEach(() => {
  accepts = true;
  studied.length = 0;
});

test('"Study these words" opens the window of new decks with what they are looking at, for who has signed in', async () => {
  const source = { list: 'jlpt-n5' };
  const page = mount(SourceButton, { props: { source, label: 'Study' }, global });
  accepts = false;
  await page.trigger('click');
  expect(useNewDeck().value).toBeNull();
  accepts = true;
  await page.trigger('click');
  expect(useNewDeck().value).toEqual({ source });
});

test('an episode is watched once, and the next one is another', async () => {
  const page = mount(WatchedButton, { props: { media: 'bocchi', episode: 5 }, global });
  accepts = false;
  await page.trigger('click');
  await flushPromises();
  expect([page.text(), page.attributes('disabled')]).toEqual(['I watched it', undefined]);
  accepts = true;
  await page.trigger('click');
  await flushPromises();
  expect([page.text(), page.attributes('disabled')]).toEqual(['Watched', '']);
  expect(studied.at(-1)).toEqual([{ media: 'bocchi', episode: 5 }]);
  await page.setProps({ episode: 6 });
  expect(page.text()).toBe('I watched it');
});

describe('SentencePicker', () => {
  const word = (wordId: number, headword: string, b: number, extra: Partial<SentenceWord> = {}): SentenceWord => ({
    wordId,
    headword,
    reading: null,
    furigana: null,
    gloss: `meaning ${wordId}`,
    b,
    e: b + headword.length,
    known: false,
    key: null,
    ...extra,
  });
  const picking = () => useState<object | null>('nd-study-picking', () => null);
  let words: SentenceWord[] | Error;
  beforeEach(() => {
    words = [word(1, '毎日', 0), word(2, 'パン', 2, { known: true }), word(3, '食べる', 5)];
    vi.stubGlobal('$fetch', async () => {
      if (words instanceof Error) throw words;
      return { words };
    });
  });
  async function render(matches: Array<{ b: number; e: number }> = []) {
    const page = mount(SentencePicker, { global });
    picking().value = { publicId: 'scene-1', text: '毎日パンを食べる', matches };
    await flushPromises();
    return page;
  }
  const chosen = (page: Awaited<ReturnType<typeof render>>) =>
    page.findAll<HTMLInputElement>('input').flatMap((box) => (box.element.checked ? [Number(box.element.value)] : []));

  test('the word the reader searched comes chosen, and is studied with this scene', async () => {
    const page = await render([{ b: 5, e: 8 }]);
    expect(chosen(page)).toEqual([3]);
    await page.find('[data-testid="study-pick-save"]').trigger('click');
    await flushPromises();
    expect(studied).toEqual([[[{ wordId: 3, headword: '食べる', reading: null, segment: 'scene-1' }], 'scene']]);
    expect(page.find('[role="dialog"]').exists()).toBe(false);
  });

  test('without a search, the only word they do not know does; with several, the reader chooses', async () => {
    words = [word(1, '毎日', 0, { known: true }), word(3, '食べる', 5)];
    expect(chosen(await render())).toEqual([3]);
    words = [word(1, '毎日', 0), word(3, '食べる', 5)];
    const page = await render();
    expect(chosen(page)).toEqual([]);
    expect(page.find('[data-testid="study-pick-save"]').attributes('disabled')).toBeDefined();
  });

  test('a word already studied cannot be chosen again', async () => {
    words = [word(3, '食べる', 5, { key: '3:たべる:reading' })];
    const page = await render([{ b: 5, e: 8 }]);
    expect(chosen(page)).toEqual([]);
    expect(page.find('[data-testid="study-pick-word-3"]').attributes('disabled')).toBeDefined();
    expect(page.find('.pick__state').text()).toBe('Studying');
  });

  test('it stays open when the words could not be saved, and can load again after a failure', async () => {
    accepts = false;
    const page = await render([{ b: 5, e: 8 }]);
    await page.find('[data-testid="study-pick-save"]').trigger('click');
    await flushPromises();
    expect(page.find('[role="dialog"]').exists()).toBe(true);

    words = new Error('down');
    const broken = await render();
    expect(broken.findAll('input')).toHaveLength(0);
    words = [word(1, '毎日', 0)];
    await broken.find('.pick__none button').trigger('click');
    await flushPromises();
    expect(chosen(broken)).toEqual([1]);
  });
});
