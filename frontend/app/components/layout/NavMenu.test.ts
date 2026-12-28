// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';

const hasPendingPoll = ref(false);
const isLoggedIn = ref(false);
const openLoginModal = vi.fn();

vi.stubGlobal('useI18n', () => ({ t: (key: string) => key, locale: ref('en') }));
vi.stubGlobal('useLocalePath', () => (path: string) => `/es${path}`);
vi.stubGlobal('useOpenPolls', () => ({ hasPendingPoll }));
vi.stubGlobal('userStore', () => ({
  get isLoggedIn() {
    return isLoggedIn.value;
  },
}));
vi.stubGlobal('useLoginModal', () => ({ openLoginModal }));

import { navMenu } from '~/utils/navMenu';
import NavMenu from './NavMenu.vue';

function render(signedIn = false) {
  isLoggedIn.value = signedIn;
  openLoginModal.mockClear();
  return mount(NavMenu, {
    props: { groups: navMenu(signedIn) },
    global: {
      stubs: {
        SearchDropdownContainer: { template: '<div class="group"><slot /><slot name="content" /></div>' },
        SearchDropdownMainButton: { props: ['testId'], template: '<button :data-testid="testId"><slot /></button>' },
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        ClientOnly: { template: '<slot />' },
        UiBaseIcon: true,
        LayoutVocabularyMoved: {
          props: ['variant'],
          template: '<p data-testid="vocabulary-moved" :data-variant="variant" />',
        },
      },
    },
  });
}

describe('NavMenu', () => {
  test.each([true, false])('marks only the new tools as beta (signed in: %s)', (signedIn) => {
    const wrapper = render(signedIn);
    expect(wrapper.findAll('.nd-beta')).toHaveLength(3);
    for (const id of ['nav-reader', 'nav-study', 'nav-tools-health']) {
      expect(wrapper.get(`[data-testid="${id}"] .nd-beta`).text()).toBe('Beta');
    }
  });

  test('all desktop categories with dropdowns support mouse hover', () => {
    const groups = render(true).findAll('.group');
    expect(groups).toHaveLength(3);
    for (const group of groups) expect(group.attributes('open-on-hover')).toBeDefined();
  });

  test('groups study resources under Explore and opens the login modal for gated Tools items when signed out', async () => {
    const wrapper = render();

    expect(
      wrapper.findAll('button[data-testid^="nav-menu-"]').map((button) => button.attributes('data-testid')),
    ).toEqual(['nav-menu-explore', 'nav-menu-tools', 'nav-menu-community']);
    await wrapper.get('[data-testid="nav-dictionaries"]').trigger('click');
    expect(openLoginModal).toHaveBeenCalledWith('mining');
    expect(wrapper.get('[data-testid="nav-tools-kanji"]').attributes('href')).toBe('/es/kanji?view=progress');
    expect(wrapper.find('a[href="/docs/api/index.html"]').exists()).toBe(false);
    expect(wrapper.find('a[href*="discord.gg"]').exists()).toBe(false);
    const links = wrapper.findAll('.group a').map((link) => link.attributes('href'));
    expect(links.slice(0, 3)).toEqual(['/es/media', '/es/stats', '/es/reader']);
    expect(links.slice(3, 5)).toEqual(['/es/kanji', '/es/learn']);
    expect(links).not.toContain('/es/grammar');
    expect(links).not.toContain('/es/vocabulary');
    expect(links).toContain('/es/polls');
    expect(links).toContain('/es/blog');
    expect(links).toContain('/es/about');
    expect(wrapper.text()).toContain('navbar.descriptions.learn');
  });

  test('renders Tools in two columns alongside Explore and Community', () => {
    const wrapper = render(true);
    expect(wrapper.findAll('button').map((button) => button.attributes('data-testid'))).toEqual([
      'nav-menu-explore',
      'nav-menu-tools',
      'nav-menu-community',
    ]);
    const menu = wrapper.findAll('.group')[1]!;
    expect(menu.attributes('dropdown-container-class')).toContain('grid-cols-2');
    expect(menu.get('button').attributes('data-testid')).toBe('nav-menu-tools');
    expect(menu.findAll('h3').map((title) => title.text())).toEqual(['navbar.menu.library', 'navbar.menu.anki']);
    expect(menu.findAll('h3').map((title) => title.element.parentElement?.querySelectorAll('a').length)).toEqual([
      4, 2,
    ]);
    expect(menu.findAll('a').map((link) => link.attributes('href'))).toEqual([
      '/es/study',
      '/es/kanji?view=progress',
      '/es/tools/dictionaries',
      '/es/tools/collections',
      '/es/tools/anki',
      '/es/tools/card-health',
    ]);
  });

  test('My vocabulary left Tools, and where it was a signed-in reader may find a notice that says where it went', () => {
    const library = render(true).findAll('.group')[1]!.get('h3').element.parentElement!;
    const order = [...library.children].map((child) => child.getAttribute('data-testid'));
    expect(order.slice(1, 4)).toEqual(['nav-study', 'vocabulary-moved', 'nav-tools-kanji']);
    expect(library.querySelector('[data-testid="vocabulary-moved"]')?.getAttribute('data-variant')).toBe('dropdown');
    expect(render(false).find('[data-testid="vocabulary-moved"]').exists()).toBe(false);
    expect(render(true).find('[data-testid="nav-tools-vocabulary"]').exists()).toBe(false);
  });

  test('keeps public menus working across auth state changes', async () => {
    const wrapper = render();
    for (const signedIn of [true, false]) {
      await wrapper.setProps({ groups: navMenu(signedIn) });
      expect(wrapper.find('[data-testid="nav-menu-tools"]').exists()).toBe(true);
      expect(wrapper.get('[data-testid="nav-polls"]').attributes('href')).toBe('/es/polls');
      expect(wrapper.findAll('h3')).toHaveLength(6);
    }
  });

  test('marks the community menu and the polls link while a poll waits for a vote', async () => {
    const wrapper = render();
    expect(wrapper.findAll('.rounded-full')).toHaveLength(0);

    hasPendingPoll.value = true;
    await wrapper.vm.$nextTick();

    expect(wrapper.findAll('.rounded-full')).toHaveLength(2);
  });
});
