// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import { nextTick, reactive, ref } from 'vue';

/** The site around the shelf, which goes away while a book is open. */

const route = reactive<{ query: Record<string, string> }>({ query: {} });
vi.stubGlobal('useRoute', () => route);
vi.stubGlobal('useThemeWindow', () => ref(true));
import ReaderLayout from './reader.vue';

test('an open book has the whole window, and the site comes back with the shelf', async () => {
  const site = ['LayoutHeader', 'LayoutFooter', 'CommonFabDock', 'CommonFeedbackWidget', 'LazyUserThemeWindow'];
  const others = ['AuthModalLoginSignUp', 'LayoutImpersonationBanner', 'LayoutTierPreviewBanner'];
  const layout = mount(ReaderLayout, {
    slots: { default: '<p data-testid="page" />' },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: Object.fromEntries(
        [...site, ...others].map((name) => [name, { template: `<div data-testid="${name}" />` }]),
      ),
    },
    attachTo: document.body,
  });
  const seen = () =>
    site.filter(
      (name) => layout.find(`[data-testid="${name}"]`).exists() && layout.get(`[data-testid="${name}"]`).isVisible(),
    );
  expect(seen()).toEqual(site);

  route.query = { book: 'a' };
  await nextTick();
  expect(seen()).toEqual([]);
  expect(layout.get('[data-testid="page"]').isVisible()).toBe(true);

  route.query = { statistics: '' };
  await nextTick();
  expect(seen()).toEqual(site);
  layout.unmount();
});
