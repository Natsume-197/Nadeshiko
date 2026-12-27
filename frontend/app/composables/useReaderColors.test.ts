import { flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, reactive, ref, watch } from 'vue';

const user = reactive({ isLoggedIn: true });
const openLoginModal = vi.fn();
const navigateTo = vi.fn();
const vocabulary = {
  overview: ref<object | null>({}),
  loadOverview: vi.fn(),
  isEnabled: ref(true),
  hasProfile: ref(true),
  sessionOverrides: ref<Record<number, string | null>>({}),
  wordStates: ref<Record<number, { state: string }>>({}),
};
const fetcher = vi.fn();
vi.stubGlobal('useVocabulary', () => vocabulary);
vi.mock('~/stores/auth', () => ({ userStore: () => user }));
vi.stubGlobal('useLocalePath', () => (path: string) => `/es${path}`);
vi.stubGlobal('useLoginModal', () => ({ openLoginModal }));
vi.stubGlobal('navigateTo', navigateTo);
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));
vi.stubGlobal('$fetch', fetcher);
vi.stubGlobal('watch', watch);
import { useReaderColors } from './useReaderColors';

const tell = vi.fn();
const common = ref(0);
let scope = effectScope();
const start = () => scope.run(() => useReaderColors(tell, common))!;
/** The keys of each colour, as they were last told. */
const painted = () => tell.mock.lastCall?.[0].marks.map((mark: { keys: number[] }) => mark.keys);

beforeEach(() => {
  scope.stop();
  scope = effectScope();
  vi.clearAllMocks();
  user.isLoggedIn = true;
  vocabulary.overview.value = {};
  vocabulary.isEnabled.value = true;
  vocabulary.hasProfile.value = true;
  vocabulary.sessionOverrides.value = {};
  vocabulary.wordStates.value = {};
  common.value = 0;
  fetcher.mockReset().mockResolvedValue({ known: [1], ignored: [2], learning: [3, 4], new: [4] });
});

describe('the colours of a book', () => {
  it('are offered only to somebody with a vocabulary', async () => {
    await start().offer();
    expect(tell).toHaveBeenCalledWith({ type: 'reader:colors', known: true });
  });

  it('say what is missing, and where to get it', async () => {
    vocabulary.hasProfile.value = false;
    const colors = start();
    await colors.offer();
    expect(tell.mock.calls).toEqual([[{ type: 'reader:colors-need', text: 'reader.colors.addVocabulary' }]]);
    colors.help();
    expect(navigateTo).toHaveBeenCalledWith('/es/tools/vocabulary');

    user.isLoggedIn = false;
    await flushPromises();
    expect(tell).toHaveBeenLastCalledWith({ type: 'reader:colors-need', text: 'reader.colors.signIn' });
    colors.help();
    expect(openLoginModal).toHaveBeenCalledWith('reader_colors');

    // Signed in without leaving the book.
    user.isLoggedIn = true;
    vocabulary.hasProfile.value = true;
    await flushPromises();
    expect(tell).toHaveBeenLastCalledWith({ type: 'reader:colors', known: true });
  });

  it('say nothing when the vocabulary could not be read', async () => {
    vocabulary.overview.value = null;
    vocabulary.hasProfile.value = false;
    await start().offer();
    expect(tell).not.toHaveBeenCalled();
  });

  it('are for the new words, the ones being learnt and the cards not studied', async () => {
    await start().paintKeys([1, 2, 3, 4, 5], true);
    expect(tell).toHaveBeenCalledWith({
      type: 'reader:marks',
      marks: [
        { id: 'unknown', name: 'reader.colors.unknown', color: '#5eead4', keys: [5] },
        { id: 'learning', name: 'reader.colors.learning', color: '#f87171', keys: [3] },
        { id: 'new', name: 'reader.colors.new', color: '#b9a3ff', keys: [4] },
      ],
      known: [1],
    });
  });

  it('say that a word is known also when it is through another one', async () => {
    vocabulary.wordStates.value = { 5: { state: 'covered' } };
    await start().paintKeys([1, 5, 6], true);
    expect(tell.mock.lastCall?.[0].known).toEqual([1, 5]);
  });

  it('change as soon as a word is marked in the card', async () => {
    await start().paintKeys([3, 5], true);
    vocabulary.sessionOverrides.value = { 5: 'known' };
    await nextTick();
    expect(painted()).toEqual([[], [3], []]);
  });

  it('ask once for each word, and again for the ones that failed', async () => {
    const { paintKeys } = start();
    fetcher.mockRejectedValueOnce(new Error('down'));
    await paintKeys([5], true);
    expect(painted()).toEqual([[], [], []]);
    await paintKeys([6], true);
    await paintKeys([6, 7], false);
    expect(fetcher.mock.calls.map(([, { body }]) => body.ids)).toEqual([[5], [5, 6], [7]]);
    expect(tell.mock.lastCall?.[0].marks[0]).toMatchObject({ color: '#0f766e', keys: [5, 6, 7] });
  });

  it('may leave out the new words that are not common, but none that is studied', async () => {
    await start().paintKeys([3, 5, 6, 7], true);
    expect(painted()).toEqual([[5, 6, 7], [3], []]);
    fetcher.mockResolvedValue({ known: [], ignored: [], learning: [3], new: [], ranks: { 5: 800, 6: 7_000 } });
    common.value = 10_000;
    await flushPromises();
    expect(painted()).toEqual([[5, 6], [3], []]);
    common.value = 5_000;
    await flushPromises();
    expect(painted()).toEqual([[5], [3], []]);
    common.value = 0;
    await flushPromises();
    expect(painted()).toEqual([[5, 6, 7], [3], []]);
    // How common they are is asked once, and only when it matters.
    expect(fetcher.mock.calls.map(([, { body }]) => body)).toEqual([
      { ids: [3, 5, 6, 7], ranks: false },
      { ids: [3, 5, 6, 7], ranks: true },
    ]);
  });

  it('are all there while nobody knows how common they are', async () => {
    common.value = 5_000;
    await start().paintKeys([5], true);
    expect(painted()).toEqual([[5], [], []]);
  });
});

describe('the words of its sentences', () => {
  it('go back with the number of the question, and without words when it failed', async () => {
    const { findWords } = start();
    fetcher.mockResolvedValueOnce({ words: [[0, 1, 9]], readings: [['カサ']] });
    await findWords(7, ['傘']);
    expect(tell).toHaveBeenCalledWith({ type: 'reader:words', id: 7, words: [[0, 1, 9]], readings: [['カサ']] });
    fetcher.mockRejectedValueOnce(new Error('down'));
    await findWords(8, ['傘']);
    await flushPromises();
    expect(tell).toHaveBeenLastCalledWith({ type: 'reader:words', id: 8 });
  });
});
