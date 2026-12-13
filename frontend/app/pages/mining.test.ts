// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { nextTick, reactive, ref } from 'vue';

const isLoggedIn = ref(false);
const openLoginModal = vi.fn();
const navigateTo = vi.fn();
const route = reactive({ path: '/en/mining', params: {}, query: {}, fullPath: '/en/mining' });

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (k: string) => k, locale: ref('en') }) }));
vi.mock('vue-router', () => ({ useRoute: () => route }));
vi.stubGlobal('useLocalePath', () => (p: string) => `/en${p}`);
vi.stubGlobal('definePageMeta', vi.fn());
vi.stubGlobal('useSeoMeta', vi.fn());
vi.stubGlobal('navigateTo', navigateTo);
vi.stubGlobal('useDragScroll', () => ({ onMouseDown: vi.fn(), scrollerRef: ref(null) }));
vi.stubGlobal('useLoginModal', () => ({
  openLoginModal,
  closeLoginModal: vi.fn(),
  isLoginModalOpen: ref(false),
}));
vi.stubGlobal('userStore', () => ({
  get isLoggedIn() {
    return isLoggedIn.value;
  },
  user: { id: 'u1' },
}));

import MiningShell from './mining.vue';

const mounted: { unmount: () => void }[] = [];

function render(path = '/en/mining/vocabulary') {
  route.path = path;
  route.fullPath = path;
  const wrapper = mount(MiningShell, {
    global: {
      mocks: { $t: (k: string) => k },
      stubs: {
        NuxtLink: { props: ['to'], inheritAttrs: true, template: '<a :href="to"><slot /></a>' },
        NuxtPage: true,
        UiBaseIcon: true,
      },
    },
  });
  mounted.push(wrapper);
  return wrapper;
}

beforeEach(() => {
  vi.clearAllMocks();
  isLoggedIn.value = false;
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

describe('signed-out visitors', () => {
  test('see the mining intro instead of the authed workspace', () => {
    const wrapper = render('/en/mining');

    expect(wrapper.find('[data-testid="mining-guest"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="mining-shell"]').exists()).toBe(false);
  });

  test('clicking sign in opens the login modal attributed to mining', async () => {
    const wrapper = render('/en/mining');

    await wrapper.get('[data-testid="mining-guest-login"]').trigger('click');

    expect(openLoginModal).toHaveBeenCalledWith('mining');
  });

  test('login from a leech bookmark keeps the destination', async () => {
    render('/es/mining/leeches');
    isLoggedIn.value = true;
    await nextTick();
    expect(navigateTo).toHaveBeenCalledWith(expect.objectContaining({ path: '/en/studio/card-health' }), {
      replace: true,
    });
  });

  test('signing in from bare /mining opens Studio', async () => {
    render('/en/mining');

    isLoggedIn.value = true;
    await nextTick();

    expect(navigateTo).toHaveBeenCalledWith(
      { path: '/en/studio/vocabulary', query: {}, hash: undefined },
      { replace: true },
    );
  });
});
