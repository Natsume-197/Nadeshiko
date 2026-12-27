import { flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, ref, watch } from 'vue';

const vocabulary = {
  loadOverview: vi.fn(),
  isEnabled: ref(true),
  hasProfile: ref(true),
  sessionOverrides: ref<Record<number, string | null>>({}),
  wordStates: ref<Record<number, { state: string }>>({}),
};
const fetcher = vi.fn();
vi.stubGlobal('useVocabulary', () => vocabulary);
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));
vi.stubGlobal('$fetch', fetcher);
vi.stubGlobal('watch', watch);
import { useReaderColors } from './useReaderColors';

const tell = vi.fn();
let scope = effectScope();
const start = () => scope.run(() => useReaderColors(tell))!;
/** The keys of each colour, as they were last told. */
const painted = () => tell.mock.lastCall?.[0].marks.map((mark: { keys: number[] }) => mark.keys);

beforeEach(() => {
  scope.stop();
  scope = effectScope();
  vi.clearAllMocks();
  vocabulary.isEnabled.value = true;
  vocabulary.hasProfile.value = true;
  vocabulary.sessionOverrides.value = {};
  vocabulary.wordStates.value = {};
  fetcher.mockReset().mockResolvedValue({ known: [1], ignored: [2], learning: [3, 4], new: [4] });
});

describe('the colours of a book', () => {
  it('are offered only to somebody with a vocabulary', async () => {
    await start().offer();
    expect(tell).toHaveBeenCalledWith({ type: 'reader:colors' });
    tell.mockClear();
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
    });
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
});

describe('the words of its sentences', () => {
  it('go back with the number of the question, and without words when it failed', async () => {
    const { findWords } = start();
    fetcher.mockResolvedValueOnce({ words: [[0, 1, 9]] });
    await findWords(7, ['傘']);
    expect(tell).toHaveBeenCalledWith({ type: 'reader:words', id: 7, words: [[0, 1, 9]] });
    fetcher.mockRejectedValueOnce(new Error('down'));
    await findWords(8, ['傘']);
    await flushPromises();
    expect(tell).toHaveBeenLastCalledWith({ type: 'reader:words', id: 8 });
  });
});
