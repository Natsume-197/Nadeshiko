// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { nextTick, reactive, ref } from 'vue';

/** Route changes close the drawer automatically; controls opening panels must close it explicitly. */
const isLoggedIn = ref(false);
const isAdmin = ref(false);
const hasPlus = ref(false);
const logout = vi.fn();
const openFeedback = vi.fn();
const showLoginModal = vi.fn();
const navigateTo = vi.fn();
const isThemeWindowOpen = ref(false);
const route = reactive({ fullPath: '/', path: '/', params: {}, query: {} });

vi.stubGlobal('useI18n', () => ({ t: (k: string) => k, locale: ref('en') }));
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useLocalePath', () => (p: string) => `/en${p}`);
vi.stubGlobal('useThemeWindow', () => isThemeWindowOpen);
vi.stubGlobal('useLoginModal', () => ({
  openLoginModal: showLoginModal,
  closeLoginModal: vi.fn(),
  isLoginModalOpen: ref(false),
}));
vi.stubGlobal('useFeedbackWidget', () => ({ openFeedback, isFeedbackOpen: ref(false) }));
vi.stubGlobal('navigateTo', navigateTo);
vi.stubGlobal('userStore', () => ({
  get isLoggedIn() {
    return isLoggedIn.value;
  },
  get isAdmin() {
    return isAdmin.value;
  },
  get hasPlus() {
    return hasPlus.value;
  },
  logout,
  user: { id: 'u1', name: 'Reader' },
  userName: 'Reader',
}));

const checkVocabularyMoved = vi.fn();
vi.stubGlobal('useVocabularyMoved', () => ({ shown: ref(true), check: checkVocabularyMoved, close: vi.fn() }));

import { useEnterSubmit } from '~/composables/useEnterSubmit';
vi.stubGlobal('useEnterSubmit', useEnterSubmit);

import Header from './Header.vue';
import LayoutPlusSign from './PlusSign.vue';
import StudyHeaderLink from '../study/HeaderLink.vue';

vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
const waiting = ref<{ due: number; fresh: number; minutes: number | null } | null>(null);
vi.stubGlobal('useStudyWaiting', () => ({ waiting, prepare: vi.fn(), load: vi.fn() }));

const mounted: { unmount: () => void }[] = [];

function render() {
  const wrapper = mount(Header, {
    global: {
      mocks: { $t: (k: string) => k },
      stubs: {
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        NuxtImg: true,
        UiBaseIcon: true,
        SearchDropdownContainer: { template: '<div><slot /><slot name="content" /></div>' },
        SearchDropdownMainButton: { template: '<button><slot /></button>' },
        SearchDropdownItem: {
          props: ['text'],
          emits: ['click'],
          template: '<button @click="$emit(\'click\')">{{ text }}</button>',
        },
        // The drawer IS a BaseModal: stubbed as `true` it renders whatever its
        // `open` prop says, and every assertion about the drawer being shut
        // fails -- or worse, passes for the wrong reason.
        CommonBaseModal: { props: ['open'], template: '<div v-if="open"><slot /></div>' },
        LayoutLocaleSwitcher: true,
        LayoutNavMenu: true,
        StudyHeaderLink,
        LayoutPlusSign,
        LayoutVocabularyMoved: {
          props: ['variant'],
          template: '<p data-testid="vocabulary-moved" :data-variant="variant" />',
        },
        CommonFeedbackWidget: true,
      },
    },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  return wrapper;
}

const has = (w: ReturnType<typeof render>, id: string) => w.find(`[data-testid="${id}"]`).exists();
const get = (w: ReturnType<typeof render>, id: string) => w.get(`[data-testid="${id}"]`);
const drawerOpen = (w: ReturnType<typeof render>) => w.find('[data-testid="nav-menu"]').exists();

async function openDrawer(w: ReturnType<typeof render>) {
  await get(w, 'hamburger-menu').trigger('click');
  await nextTick();
}

beforeEach(() => {
  vi.clearAllMocks();
  waiting.value = null;
  isLoggedIn.value = false;
  isAdmin.value = false;
  hasPlus.value = false;
  isThemeWindowOpen.value = false;
  route.fullPath = '/';
});

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
  document.body.replaceChildren();
});

test('the logo ends in a plus sign for who has Plus, in the header and in the drawer', async () => {
  isLoggedIn.value = true;
  const wrapper = render();
  await openDrawer(wrapper);
  expect(has(wrapper, 'logo-plus')).toBe(false);

  hasPlus.value = true;
  await nextTick();
  const signs = wrapper.findAll('a[href="/en/"] [data-testid="logo-plus"]');
  expect(signs).toHaveLength(2);
  expect(signs[0]?.attributes('aria-label')).toBe('Plus');
});

test.each([false, true])(
  'Review and Reader are in the wide header and in the drawer (signed in: %s)',
  async (signedIn) => {
    isLoggedIn.value = signedIn;
    const wrapper = render();
    for (const [page, name] of [
      ['study', 'navbar.buttons.study'],
      ['reader', 'navbar.buttons.readerShort'],
    ]) {
      // Once, besides the button that Review has on a small screen.
      const links = wrapper.findAll(`header a[href="/en/${page}"]:not([data-testid="nav-study-button"])`);
      expect(links).toHaveLength(1);
      expect(links[0]?.text()).toBe(name);
    }

    await openDrawer(wrapper);
    expect(get(wrapper, 'nav-study-mobile').attributes('href')).toBe('/en/study');
    expect(get(wrapper, 'nav-study-mobile').text()).toBe('navbar.buttons.study');
    expect(get(wrapper, 'nav-reader-mobile').attributes('href')).toBe('/en/reader');
    expect(get(wrapper, 'nav-reader-mobile').text()).toBe('navbar.buttons.readerShort');
  },
);

test('Review shows today’s cards and time, then marks an empty queue as done', async () => {
  isLoggedIn.value = true;
  waiting.value = { due: 9, fresh: 3, minutes: 4 };
  const link = get(render(), 'nav-study');
  expect(link.text()).toContain('12');
  expect(link.attributes('title')).toContain('study.minutes');
  waiting.value = { due: 120, fresh: 0, minutes: null };
  await nextTick();
  expect(link.text()).toContain('99+');
  expect(link.attributes('title')).toContain('120');
  expect(link.attributes('title')).not.toContain('study.minutes');
  waiting.value = { due: 0, fresh: 0, minutes: 0 };
  await nextTick();
  expect(link.attributes('title')).toContain('study.today.allDone');
  expect(link.text()).not.toContain('99+');
});

test('on a small screen Review is a button before the bell, with its count, for who is signed in', async () => {
  isLoggedIn.value = true;
  waiting.value = { due: 9, fresh: 3, minutes: 4 };
  const wrapper = render();
  const button = get(wrapper, 'nav-study-button');
  expect(button.attributes('href')).toBe('/en/study');
  expect(button.text()).toBe('12');
  expect(button.attributes('aria-label')).toContain('navbar.buttons.study');
  const inOrder = '[data-testid="nav-study-button"], notificationsnotificationbell, [data-testid="hamburger-menu"]';
  const [first, bell, menu] = wrapper.findAll(inOrder);
  expect(first?.attributes('data-testid')).toBe('nav-study-button');
  expect(bell?.attributes('variant')).toBe('mobile');
  expect(menu?.attributes('data-testid')).toBe('hamburger-menu');
  waiting.value = { due: 0, fresh: 0, minutes: 0 };
  await nextTick();
  expect(button.text()).toBe('');
  isLoggedIn.value = false;
  await nextTick();
  expect(has(wrapper, 'nav-study-button')).toBe(false);
});

describe('what a signed-OUT reader is offered', () => {
  test('a way in', async () => {
    const wrapper = render();
    await openDrawer(wrapper);

    expect(has(wrapper, 'nav-login')).toBe(true);
    expect(wrapper.findAll('a[href*="discord.gg"], a[href*="github.com"]')).toHaveLength(0);
    expect(has(wrapper, 'nav-mining')).toBe(false);
    expect(has(wrapper, 'nav-mining-mobile')).toBe(false);
  });

  test('the themes, in their window, from the menu and from the drawer', async () => {
    const wrapper = render();
    await get(wrapper, 'nav-themes').trigger('click');
    expect(isThemeWindowOpen.value).toBe(true);

    isThemeWindowOpen.value = false;
    await openDrawer(wrapper);
    await get(wrapper, 'nav-themes-mobile').trigger('click');
    expect(isThemeWindowOpen.value).toBe(true);
    expect(drawerOpen(wrapper)).toBe(false);
  });

  test('and none of the account pages, which would be dead ends', async () => {
    const wrapper = render();
    await openDrawer(wrapper);

    for (const id of [
      'nav-settings',
      'nav-my-vocabulary',
      'nav-my-vocabulary-mobile',
      'nav-collections',
      'nav-anki',
      'nav-logout',
    ]) {
      expect(has(wrapper, id)).toBe(false);
    }
  });
});

describe('what a signed-IN reader is offered', () => {
  beforeEach(() => {
    isLoggedIn.value = true;
  });

  test('their account pages', async () => {
    const wrapper = render();
    await openDrawer(wrapper);

    expect(has(wrapper, 'nav-settings')).toBe(true);
    expect(has(wrapper, 'nav-mining')).toBe(false);
    expect(has(wrapper, 'nav-mining-mobile')).toBe(false);
    expect(has(wrapper, 'nav-tools-mobile')).toBe(false);
    expect(has(wrapper, 'nav-category-explore')).toBe(true);
    expect(has(wrapper, 'nav-category-tools')).toBe(true);
    expect(has(wrapper, 'nav-category-community')).toBe(false);
    for (const suffix of ['', '-mobile']) {
      expect(get(wrapper, `nav-api${suffix}`).attributes('href')).toBe('/docs/api/index.html');
      const plus = get(wrapper, `nav-plus${suffix}`);
      expect(plus.attributes('href')).toBe('/en/plus');
    }

    // Drill into Tools category
    await get(wrapper, 'nav-category-tools').trigger('click');
    expect(wrapper.findAll('[data-testid="nav-menu"] h3').map((title) => title.text())).toEqual([
      'navbar.menu.library',
      'navbar.menu.anki',
    ]);
    expect(wrapper.find('[data-testid="nav-menu"] a[href="/en/kanji?view=progress"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="nav-menu"] a[href="/en/tools/collections"]').exists()).toBe(true);
    for (const slug of ['card-health', 'anki', 'dictionaries']) {
      expect(wrapper.find(`[data-testid="nav-menu"] a[href="/en/tools/${slug}"]`).exists()).toBe(true);
    }
    // My vocabulary is not in Tools any more: where it was, a notice says where it went.
    expect(wrapper.find('[data-testid="nav-menu"] a[href^="/en/tools/vocabulary"]').exists()).toBe(false);
    expect(get(wrapper, 'vocabulary-moved').attributes('data-variant')).toBe('drawer');

    // Back returns to root menu
    await get(wrapper, 'nav-category-back').trigger('click');
    expect(has(wrapper, 'nav-category-tools')).toBe(true);
  });

  test('My vocabulary, in the profile menu and in the account part of the drawer', async () => {
    const wrapper = render();
    await openDrawer(wrapper);

    for (const id of ['nav-my-vocabulary', 'nav-my-vocabulary-mobile']) {
      expect(get(wrapper, id).attributes('href')).toBe('/en/tools/vocabulary?via=profile');
    }
    expect(checkVocabularyMoved).toHaveBeenCalled();
  });

  test.each([true, false])('Requests, in the profile menu and in the drawer (signed in: %s)', async (signedIn) => {
    isLoggedIn.value = signedIn;
    const wrapper = render();
    await openDrawer(wrapper);

    for (const id of ['nav-requests', 'nav-requests-mobile']) {
      expect(get(wrapper, id).attributes('href')).toBe('/en/requests');
      expect(get(wrapper, id).text()).toBe('navbar.buttons.requests');
    }
  });

  test('what is done here goes first, then the menus, and the API last, on a phone too', async () => {
    const wrapper = render();
    const order = (ids: string[]) => {
      const selector = ids.map((id) => (id.startsWith('nav-') ? `[data-testid="${id}"]` : id)).join(', ');
      return wrapper.findAll(selector).map((item) => item.attributes('data-testid') ?? 'layout-nav-menu-stub');
    };
    const wide = ['nav-study', 'nav-reader', 'layout-nav-menu-stub', 'nav-plus', 'nav-api'];
    expect(order(wide)).toEqual(wide);
    await openDrawer(wrapper);
    const phone = [
      'nav-study-mobile',
      'nav-reader-mobile',
      'nav-category-explore',
      'nav-category-tools',
      'nav-plus-mobile',
      'nav-api-mobile',
    ];
    expect(order(phone)).toEqual(phone);
  });

  test('the profile menu goes in groups: theirs, the account, the rest; signed out, signing in is first', () => {
    const order = () =>
      get(render(), 'profile-dropdown')
        .findAll('[data-testid^="nav-"], .nd-menu-divider')
        .map((item) => item.attributes('data-testid') ?? '--');
    isAdmin.value = true;
    expect(order()).toEqual([
      'nav-my-vocabulary',
      'nav-requests',
      '--',
      'nav-settings',
      'nav-admin',
      '--',
      'nav-themes',
      'nav-logout',
    ]);
    isLoggedIn.value = false;
    isAdmin.value = false;
    expect(order()).toEqual(['nav-login', 'nav-requests', 'nav-themes']);
  });

  test('a way out', async () => {
    const wrapper = render();
    await openDrawer(wrapper);

    expect(has(wrapper, 'nav-logout')).toBe(true);
  });

  test('and not the sign-in prompt', async () => {
    const wrapper = render();
    await openDrawer(wrapper);

    expect(has(wrapper, 'nav-login')).toBe(false);
  });

  test('and not the admin links for a regular reader', async () => {
    const wrapper = render();
    await openDrawer(wrapper);

    expect(has(wrapper, 'nav-admin')).toBe(false);
    expect(has(wrapper, 'nav-admin-mobile')).toBe(false);
  });

  test('admins get admin dashboard links in the profile menu and mobile drawer', async () => {
    isAdmin.value = true;
    const wrapper = render();
    await openDrawer(wrapper);

    expect(has(wrapper, 'nav-admin')).toBe(true);
    expect(has(wrapper, 'nav-admin-mobile')).toBe(true);
  });

  test('signing out closes the drawer as it goes', async () => {
    const wrapper = render();
    await openDrawer(wrapper);

    await get(wrapper, 'nav-logout').trigger('click');
    await nextTick();

    expect(logout).toHaveBeenCalled();
    expect(drawerOpen(wrapper)).toBe(false);
  });
});

describe('the drawer', () => {
  test('starts shut', () => {
    expect(drawerOpen(render())).toBe(false);
  });

  test('the hamburger opens it', async () => {
    const wrapper = render();

    await openDrawer(wrapper);

    expect(drawerOpen(wrapper)).toBe(true);
  });

  test('a navigation closes it, which covers every link inside', async () => {
    const wrapper = render();
    await openDrawer(wrapper);

    route.fullPath = '/en/media';
    await nextTick();

    expect(drawerOpen(wrapper)).toBe(false);
  });

  test('opening feedback closes it too, because a panel is not a navigation', async () => {
    // Left alone the drawer sits open behind the panel it just raised.
    const wrapper = render();
    await openDrawer(wrapper);

    await get(wrapper, 'feedback-nav-link').trigger('click');
    await nextTick();

    expect(openFeedback).toHaveBeenCalled();
    expect(drawerOpen(wrapper)).toBe(false);
  });

  test('and so does the sign-in prompt, which is a modal', async () => {
    const wrapper = render();
    await openDrawer(wrapper);

    await get(wrapper, 'nav-login').trigger('click');
    await nextTick();

    expect(showLoginModal).toHaveBeenCalledWith('header');
    expect(drawerOpen(wrapper)).toBe(false);
  });
});

describe('searching from the drawer', () => {
  async function searchFor(wrapper: ReturnType<typeof render>, term: string) {
    await openDrawer(wrapper);
    const box = wrapper.find('[data-testid="nav-menu"] input');
    if (!box.exists()) throw new Error('no drawer search box');
    await box.setValue(term);
    await box.trigger('keydown', { key: 'Enter' });
    await nextTick();
  }

  test('goes to the search page for what was typed', async () => {
    const wrapper = render();

    await searchFor(wrapper, '猫');

    expect(navigateTo).toHaveBeenCalledWith(`/en/search/${encodeURIComponent('猫')}`);
  });

  test('trims it first', async () => {
    const wrapper = render();

    await searchFor(wrapper, '  猫  ');

    expect(navigateTo).toHaveBeenCalledWith(`/en/search/${encodeURIComponent('猫')}`);
  });

  test('an empty box goes nowhere', async () => {
    const wrapper = render();

    await searchFor(wrapper, '   ');

    expect(navigateTo).not.toHaveBeenCalled();
  });

  test('and closes the drawer on its way', async () => {
    const wrapper = render();

    await searchFor(wrapper, '猫');

    expect(drawerOpen(wrapper)).toBe(false);
  });
});
