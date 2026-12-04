// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';

const hasPendingPoll = ref(false);

vi.stubGlobal('useI18n', () => ({ t: (key: string) => key, locale: ref('en') }));
vi.stubGlobal('useLocalePath', () => (path: string) => `/es${path}`);
vi.stubGlobal('useOpenPolls', () => ({ hasPendingPoll }));

import NavMenu from './NavMenu.vue';

function render() {
  return mount(NavMenu, {
    global: {
      stubs: {
        SearchDropdownContainer: { template: '<div class="group"><slot /><slot name="content" /></div>' },
        SearchDropdownMainButton: { props: ['testId'], template: '<button :data-testid="testId"><slot /></button>' },
        NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
        ClientOnly: { template: '<slot />' },
        UiBaseIcon: true,
      },
    },
  });
}

describe('NavMenu', () => {
  test('shows Learn first, then Explore and Community, each with its links', () => {
    const wrapper = render();

    expect(wrapper.findAll('button').map((button) => button.attributes('data-testid'))).toEqual([
      'nav-menu-learn',
      'nav-menu-explore',
      'nav-menu-community',
    ]);
    const links = wrapper.findAll('a').map((link) => link.attributes('href'));
    expect(links.slice(0, 2)).toEqual(['/es/learn', '/es/kanji']);
    expect(links).toContain('/es/polls');
    expect(wrapper.text()).toContain('navbar.descriptions.learn');
  });

  test('marks the community menu and the polls link while a poll waits for a vote', async () => {
    const wrapper = render();
    expect(wrapper.findAll('.rounded-full')).toHaveLength(0);

    hasPendingPoll.value = true;
    await wrapper.vm.$nextTick();

    expect(wrapper.findAll('.rounded-full')).toHaveLength(2);
  });
});
