// @vitest-environment happy-dom
import { mount, flushPromises } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import { ref } from 'vue';
import { studyComponents } from '../../../test/study-components';
import Preferences from './VocabularyPreferences.vue';
const unlimited = ref(false);
const setDerivationGroup = vi.fn();
const working = ref(false);
const loadOverview = vi.fn();
vi.mock('~/composables/useVocabulary', () => ({
  useVocabulary: () => ({
    overview: ref({
      access: { unlimited },
      quota: { remaining: 7, limit: 10 },
      derivationGroups: [
        { key: 'honorific', base: '茶', derived: 'お茶', enabled: true, byDefault: true },
        { key: 'potential', base: '読む', derived: '読める', enabled: false, byDefault: false },
      ],
    }),
    loading: ref(false),
    working,
    loadOverview,
    setDerivationGroup,
  }),
}));
vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));
test('shows both groups of forms and enables an optional rule', async () => {
  const wrapper = mount(Preferences, { global: { components: studyComponents } });
  await flushPromises();
  expect(wrapper.text()).toContain('茶 → お茶');
  expect(wrapper.findAll('[role="switch"]')).toHaveLength(2);
  await wrapper.get('[aria-checked="false"]').trigger('click');
  expect(setDerivationGroup).toHaveBeenCalledWith('potential', true);
  wrapper.unmount();
});

test('shows the daily allowance in preferences only for free accounts', async () => {
  const wrapper = mount(Preferences, { global: { components: studyComponents } });
  await flushPromises();
  expect(wrapper.get('[data-testid="smart-search-daily-quota"]').text()).toContain('comprehensionFilter.dailyQuota');
  unlimited.value = true;
  await flushPromises();
  expect(wrapper.find('[data-testid="smart-search-daily-quota"]').exists()).toBe(false);
  unlimited.value = false;
  wrapper.unmount();
});
