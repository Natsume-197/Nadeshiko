// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { Told } from 'nanahoshi-reader-app';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, ref } from 'vue';
import { useDropdownState } from '~/composables/useDropdownState';

/** The word card over an open book: what the reader is told, and what it asks for. */

const fetcher = vi.fn();
vi.stubGlobal('$fetch', fetcher);
vi.stubGlobal('useDropdownState', useDropdownState);
vi.stubGlobal('useLocalePath', () => (path: string) => `/es${path}`);
const colors = { offer: vi.fn(), help: vi.fn(), findWords: vi.fn(), paintKeys: vi.fn() };
vi.mock('~/composables/useReaderColors', () => ({ useReaderColors: () => colors }));
const settings = { sounds: ref(false), common: ref(0), change: vi.fn() };
vi.mock('~/composables/useReaderSettings', () => ({ useReaderSettings: () => settings }));
vi.mock('~/utils/isDarkColor', () => ({ isDarkColor: (color: string) => color === 'black' }));
vi.mock('~/utils/wordOnPage', () => ({ wordOnPage: (_: unknown, word: object, tapped: number) => ({ word, tapped }) }));
const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({ handleApiError: (...a: unknown[]) => handleApiError(...a) }));
import WordCard from './WordCard.vue';

const token = (s: string, b: number) => ({ s, d: s, r: s, b, e: b + s.length, p: '名詞' });
/** The words of the site, of which only the signs have no card. */
const opened = vi.fn();
const allowSound = vi.fn();
const SegmentTokenText = defineComponent({
  props: ['tokens', 'anchor', 'sounds'],
  emits: ['token-click'],
  setup(props) {
    const { isTokenTooltipOpen } = useDropdownState();
    return {
      allowSound,
      open(word: string) {
        opened(word, props.anchor);
        isTokenTooltipOpen.value = true;
      },
    };
  },
  template: `<span>
    <b v-for="one in tokens" :key="one.b" :data-token="one.b" :role="one.s === '。' ? undefined : 'button'" @click="open(one.s)" />
    <i data-testid="word" @click="$emit('token-click', '傘')" />
    <i data-testid="inside" @click="$emit('token-click', '傘', { contains: true })" />
  </span>`,
});

const tell = vi.fn();
const start = () =>
  mount(WordCard, {
    props: { tell },
    global: { mocks: { $t: (key: string) => key }, stubs: { SearchSegmentTokenText: SegmentTokenText } },
  });
type Card = ReturnType<typeof start>;
async function hear(card: Card, message: object) {
  card.vm.hear(message as Told);
  await flushPromises();
}
const tap = (card: Card, id: number, offset: number, sentence = '傘を忘れた。') =>
  hear(card, { type: 'reader:sentence', id, sentence, offset, range: () => undefined });

beforeEach(() => {
  vi.clearAllMocks();
  settings.sounds.value = false;
  fetcher
    .mockReset()
    .mockResolvedValue({ tokens: [token('傘', 0), token('を', 1), token('忘れた', 2), token('。', 5)] });
});

describe('the word card over a book', () => {
  it('opens on the tapped word, and says which word it is', async () => {
    const card = start();
    await tap(card, 1, 3);
    expect(fetcher).toHaveBeenCalledWith('/api/dictionary/sentence', {
      method: 'POST',
      body: { sentence: '傘を忘れた。' },
    });
    expect(opened).toHaveBeenCalledWith('忘れた', { word: { start: 2, end: 5 }, tapped: 3 });
    expect(card.get('b').element.closest('.ph-no-capture[hidden]')).not.toBeNull();
    expect(tell.mock.calls).toEqual([[{ type: 'reader:word', id: 1, start: 2, end: 5 }]]);
  });

  it('asks for the words of a sentence once', async () => {
    const card = start();
    await tap(card, 1, 3);
    await tap(card, 2, 0);
    expect(opened.mock.calls.map(([word]) => word)).toEqual(['忘れた', '傘']);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await tap(card, 3, 0, '傘');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('tells the reader when it is closed, but not when it was the reader who closed it', async () => {
    const card = start();
    const { isTokenTooltipOpen, dismissTokenTooltips } = useDropdownState();
    await tap(card, 1, 0);
    tell.mockClear();
    await hear(card, { type: 'reader:close' });
    expect(isTokenTooltipOpen.value).toBe(false);
    expect(tell).not.toHaveBeenCalled();

    await tap(card, 2, 0);
    tell.mockClear();
    dismissTokenTooltips();
    await flushPromises();
    expect(tell.mock.calls).toEqual([[{ type: 'reader:close' }]]);
  });

  it('has nothing to say about a sign', async () => {
    const card = start();
    await tap(card, 1, 5);
    expect(opened).not.toHaveBeenCalled();
    expect(tell.mock.calls).toEqual([[{ type: 'reader:close' }]]);
  });

  it('says that a sentence could not be looked up', async () => {
    const card = start();
    fetcher.mockRejectedValueOnce(new Error('down'));
    await tap(card, 1, 0);
    expect(handleApiError).toHaveBeenCalledWith('reader:sentence-failed', expect.any(Error), {
      toastKey: 'tokenTooltip.sentenceFailed',
    });
    expect(tell.mock.calls).toEqual([[{ type: 'reader:close' }]]);
  });

  it.each(['answer', 'failure'])('stays closed when the %s comes after the reader left the word', async (end) => {
    const card = start();
    let finish = () => {};
    fetcher.mockReturnValueOnce(
      new Promise((resolve, reject) => {
        finish = () => (end === 'answer' ? resolve({ tokens: [token('傘', 0)] }) : reject(new Error('down')));
      }),
    );
    await tap(card, 1, 0);
    await hear(card, { type: 'reader:close' });
    finish();
    await flushPromises();
    expect([opened, tell, handleApiError].flatMap((called) => called.mock.calls)).toEqual([]);
  });

  it('shows under the tapped letter that the answer is on its way', async () => {
    const waiting = () => document.querySelector<HTMLElement>('[role="status"]');
    let answer = (_: object) => {};
    fetcher.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const card = start();
    const range = () => ({ getBoundingClientRect: () => new DOMRect(100, 50, 20, 28) });
    await hear(card, { type: 'reader:sentence', id: 1, sentence: '傘', offset: 0, range });
    expect([waiting()?.style.left, waiting()?.style.top]).toEqual(['110px', '78px']);
    answer({ tokens: [token('傘', 0)] });
    await flushPromises();
    expect(waiting()).toBeNull();

    fetcher.mockReturnValueOnce(new Promise(() => {}));
    await hear(card, { type: 'reader:sentence', id: 2, sentence: '雨', offset: 0, range });
    expect(waiting()).not.toBeNull();
    await hear(card, { type: 'reader:close' });
    expect(waiting()).toBeNull();
  });

  it('searches in another tab, so that the book stays where it is', async () => {
    const tab = vi.spyOn(window, 'open').mockReturnValue(null);
    const card = start();
    await tap(card, 1, 0);
    await card.get('[data-testid="word"]').trigger('click');
    await card.get('[data-testid="inside"]').trigger('click');
    const path = `/es/search/${encodeURIComponent('傘')}`;
    expect(tab.mock.calls).toEqual([
      [path, '_blank', 'noopener'],
      [`${path}?match=contains`, '_blank', 'noopener'],
    ]);
  });

  it('offers the colours, and finds and paints the words of the book', async () => {
    const card = start();
    expect(colors.offer).toHaveBeenCalled();
    await hear(card, { type: 'reader:text', id: 4, sentences: ['傘'] });
    expect(colors.findWords).toHaveBeenCalledWith(4, ['傘']);
    await hear(card, { type: 'reader:keys', keys: [1], background: 'black' });
    expect(colors.paintKeys).toHaveBeenCalledWith([1], true);
  });

  it('may say the word, which an iPhone only lets if it is known within the tap', async () => {
    const card = start();
    await tap(card, 1, 0);
    expect(allowSound).not.toHaveBeenCalled();
    settings.sounds.value = true;
    fetcher.mockReturnValueOnce(new Promise(() => {}));
    card.vm.hear({ type: 'reader:sentence', id: 2, sentence: '雨', offset: 0 } as Told);
    expect(allowSound).toHaveBeenCalledTimes(1);
    await flushPromises();
    expect(card.getComponent(SegmentTokenText).props('sounds')).toBe(true);
  });

  it('is told which of its own settings was changed', async () => {
    await hear(start(), { type: 'reader:setting', id: 'common', value: '5000' });
    expect(settings.change).toHaveBeenCalledWith('common', '5000');
  });

  it('goes with its book', async () => {
    const card = start();
    await tap(card, 1, 0);
    card.unmount();
    expect(useDropdownState().isTokenTooltipOpen.value).toBe(false);
  });
});
