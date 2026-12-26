// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';

const READER = 'https://reader.example';
const config = { public: { readerOrigin: READER } };
const fetcher = vi.fn();
const leave = vi.fn();
for (const [name, value] of Object.entries({
  ref,
  shallowRef,
  nextTick,
  onMounted,
  onBeforeUnmount,
  onBeforeRouteLeave: leave,
  definePageMeta: vi.fn(),
  useSeoMeta: vi.fn(),
  useHead: vi.fn(),
  useI18n: () => ({ t: (key: string) => key }),
  useLocalePath: () => (path: string) => `/es${path}`,
  useRuntimeConfig: () => config,
  createError: (error: object) => Object.assign(new Error('error'), error),
  $fetch: fetcher,
}))
  vi.stubGlobal(name, value);
const colors = { offer: vi.fn(), findWords: vi.fn(), paintKeys: vi.fn() };
vi.mock('~/composables/useReaderColors', () => ({ useReaderColors: () => colors }));
import Word from './word.vue';

const opened = vi.fn();
const told = vi.fn();
const parent = { postMessage: told };
const token = (s: string, b: number) => ({ s, d: s, r: s, b, e: b + s.length, p: '名詞' });

const SegmentTokenText = {
  props: ['tokens'],
  emits: ['token-click'],
  setup: () => ({ opened }),
  template: `<span><b v-for="one in tokens" :key="one.b" role="button" :data-token="one.b" @click="opened(one.s)">{{ one.s }}</b>
    <i data-testid="search" @click="$emit('token-click', '傘')" /></span>`,
};
const open = () =>
  mount(Word, {
    global: { mocks: { $t: (key: string) => key }, stubs: { SearchSegmentTokenText: SegmentTokenText } },
  });
async function ask(data: object, origin = READER, source: unknown = parent) {
  const event = new MessageEvent('message', { data: { type: 'reader:sentence', ...data }, origin });
  Object.defineProperty(event, 'source', { value: source });
  window.dispatchEvent(event);
  await flushPromises();
}

beforeEach(() => {
  vi.clearAllMocks();
  config.public.readerOrigin = READER;
  Object.defineProperty(window, 'parent', { value: parent, configurable: true });
  fetcher.mockReset().mockResolvedValue({ tokens: [token('傘', 0), token('を', 1), token('忘れた', 2)] });
});

describe('the word panel of the reader', () => {
  it('opens the card of the tapped word and says which word it is', async () => {
    const page = open();
    expect(told).toHaveBeenCalledWith({ type: 'reader:ready' }, READER);
    await ask({ id: 1, sentence: '傘を忘れた', offset: 3 });
    expect(opened).toHaveBeenCalledWith('忘れた');
    expect(told).toHaveBeenCalledWith({ type: 'reader:word', id: 1, start: 2, end: 5 }, READER);
    page.unmount();
  });

  it('hands over the text of a book and its words, only from the reader', async () => {
    const page = open();
    expect(colors.offer).toHaveBeenCalled();
    await ask({ type: 'reader:text', id: 4, sentences: ['傘'] }, 'https://other.example');
    expect(colors.findWords).not.toHaveBeenCalled();
    await ask({ type: 'reader:text', id: 4, sentences: ['傘'] });
    expect(colors.findWords).toHaveBeenCalledWith(4, ['傘']);
    await ask({ type: 'reader:keys', keys: [1] });
    expect(colors.paintKeys).toHaveBeenCalledWith([1], true);
    page.unmount();
  });

  it('parses a sentence once for all of its words', async () => {
    const page = open();
    await ask({ id: 1, sentence: '傘を忘れた', offset: 3 });
    await ask({ id: 2, sentence: '傘を忘れた', offset: 0 });
    expect(opened.mock.calls).toEqual([['忘れた'], ['傘']]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    page.unmount();
  });

  it('listens only to the reader', async () => {
    const page = open();
    await ask({ id: 1, sentence: '傘', offset: 0 }, 'https://other.example');
    await ask({ id: 1, sentence: '傘', offset: 0 }, READER, {});
    await ask({ id: 1, sentence: 'あ'.repeat(501), offset: 0 });
    expect(fetcher).not.toHaveBeenCalled();
    page.unmount();
  });

  it('keeps the sentence on screen when it cannot be looked up', async () => {
    fetcher.mockRejectedValue(new Error('down'));
    const page = open();
    await ask({ id: 1, sentence: '傘を忘れた', offset: 0 });
    expect(page.text()).toContain('傘を忘れた');
    expect(page.get('[role="alert"]').text()).toBe('tokenTooltip.sentenceFailed');
    page.unmount();
  });

  it('opens the rest of the site in another tab', async () => {
    const tab = vi.spyOn(window, 'open').mockReturnValue(null);
    const page = open();
    await ask({ id: 1, sentence: '傘を忘れた', offset: 0 });
    await page.get('[data-testid="search"]').trigger('click');
    expect(tab).toHaveBeenCalledWith(`/es/search/${encodeURIComponent('傘')}`, '_blank', 'noopener');
    expect(leave.mock.calls[0]?.[0]({ fullPath: '/es/kanji/x' })).toBe(false);
    expect(tab).toHaveBeenLastCalledWith('/es/kanji/x', '_blank', 'noopener');
    page.unmount();
  });

  it('does not exist while the reader has no address', () => {
    config.public.readerOrigin = '';
    expect(open).toThrow();
  });
});
