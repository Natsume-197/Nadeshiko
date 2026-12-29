// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { ReaderAppOptions, ReaderView } from 'nanahoshi-reader-app';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { defineComponent, nextTick, ref } from 'vue';

/** The book reader inside our page: what it is given, and what it changes around it. */

const mountReader = vi.fn();
const reader = { update: vi.fn(), unmount: vi.fn() };
const READER_APP = 'data:text/javascript,export const mount = (...given) => globalThis.mountReader(...given)';
const config = { public: { readerApp: READER_APP } };
const locale = ref('es');
const look = { attribute: ref('dark'), style: ref('') };
const push = vi.fn();
const callHook = vi.fn();
const reload = vi.fn();
const head = vi.fn();
const seo = vi.fn();
const hidePlayer = vi.fn();
for (const [name, value] of Object.entries({
  mountReader,
  definePageMeta: vi.fn(),
  useI18n: () => ({ t: (key: string) => key, locale }),
  useThemePreference: () => look,
  useNuxtApp: () => ({ callHook }),
  useRouter: () => ({ push }),
  useRuntimeConfig: () => config,
  useHead: head,
  useSeoMeta: seo,
}))
  vi.stubGlobal(name, value);
vi.mock('~/stores/player', () => ({ usePlayerStore: () => ({ hidePlayer }) }));
vi.mock('~/utils/isDarkColor', () => ({ isDarkColor: (color: string) => color === 'black' }));
import ReaderPage from './reader.vue';

const CLOSE = { type: 'reader:close', background: 'ivory' } as const;
const cards = vi.fn();
const WordCard = defineComponent({
  props: ['tell'],
  setup(props, { expose }) {
    expose({ hear: (message: object) => cards(props.tell, message) });
    return () => null;
  },
});

async function open() {
  const page = mount(ReaderPage, {
    global: { mocks: { $t: (key: string) => key, reloadNuxtApp: reload }, stubs: { ReaderWordCard: WordCard } },
    attachTo: document.body,
  });
  await vi.waitFor(() => expect(mountReader.mock.calls.length + callHook.mock.calls.length).toBeGreaterThan(0));
  await flushPromises();
  return page;
}
const given = () => mountReader.mock.lastCall![1] as Required<ReaderAppOptions>;
async function show(view: Partial<ReaderView>) {
  given().onView({ title: 'Reader', reading: false, color: null, ...view });
  await nextTick();
}
const light = () => head.mock.lastCall![0].htmlAttrs['data-theme']();

beforeEach(() => {
  vi.clearAllMocks();
  mountReader.mockReturnValue(reader);
  config.public.readerApp = READER_APP;
  locale.value = 'es';
  look.attribute.value = 'dark';
  look.style.value = '';
});

describe('the book reader', () => {
  test('is drawn with our language and light, and follows them', async () => {
    const page = await open();
    expect(page.find('[role="status"]').exists()).toBe(true);
    await show({});
    expect(page.find('[role="status"]').exists()).toBe(false);
    expect(given()).toMatchObject({ language: 'es', dark: true });
    expect(hidePlayer).toHaveBeenCalled();

    locale.value = 'ja';
    look.attribute.value = 'system';
    await nextTick();
    expect(reader.update).toHaveBeenLastCalledWith({ language: 'ja', dark: undefined });
    page.unmount();
    expect(reader.unmount).toHaveBeenCalled();
  });

  test('goes through our router, also to where it already is', async () => {
    const page = await open();
    await given().navigate('?book=a', { replace: false, state: { fromShelf: 1 } });
    expect(push).toHaveBeenLastCalledWith({
      query: { book: 'a' },
      state: { fromShelf: 1 },
      replace: false,
      force: true,
    });
    await given().navigate('', { replace: true, state: null });
    expect(push).toHaveBeenLastCalledWith({ query: {}, state: { fromShelf: 0 }, replace: true, force: true });
    page.unmount();
  });

  test('takes the title and the light of an open book, unless the theme is of their own', async () => {
    const page = await open();
    const { title, themeColor } = seo.mock.lastCall![0];
    await show({ title: '雪国', reading: true, color: 'ivory' });
    expect([title(), themeColor(), light()]).toEqual(['雪国', 'ivory', 'light']);
    expect(reader.update).toHaveBeenLastCalledWith({ language: 'es', dark: false });
    look.style.value = '--accent: pink';
    expect(light()).toBe('dark');
    look.style.value = '';
    await show({});
    expect([title(), themeColor(), light()]).toEqual(['navbar.buttons.reader', null, 'dark']);
    page.unmount();
  });

  test('gives each open book a word card of its own', async () => {
    const page = await open();
    const { name, panel } = given().dictionary;
    expect(name).toBe('Nadeshiko');
    if (typeof panel === 'string') throw new Error('It is not our card');
    const [one, other] = [vi.fn(), vi.fn()];
    const first = panel(one);
    await nextTick();
    first.hear(CLOSE);
    expect(cards).toHaveBeenLastCalledWith(one, CLOSE);

    // The next book may open before the last one is gone.
    const second = panel(other);
    first.remove?.();
    await nextTick();
    second.hear(CLOSE);
    expect(cards).toHaveBeenLastCalledWith(other, CLOSE);
    second.remove?.();
    await nextTick();
    expect(page.findComponent(WordCard).exists()).toBe(false);
    page.unmount();
  });

  test('says when it could not be loaded, and tries again', async () => {
    config.public.readerApp = 'data:text/javascript,throw new Error("gone")';
    const page = await open();
    expect(callHook).toHaveBeenCalledWith('app:chunkError', { error: expect.any(Error) });
    await page.get('[role="alert"] button').trigger('click');
    expect(reload).toHaveBeenCalledWith({ force: true });
    page.unmount();
    expect(reader.unmount).not.toHaveBeenCalled();
  });
});
