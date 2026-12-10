// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';

vi.stubGlobal('useI18n', () => ({ t: (key: string) => key, locale: ref('en') }));
const capture = vi.fn();
vi.stubGlobal('usePostHog', () => ({ capture }));

import SearchBox from './SearchBox.vue';

function render(modelValue = '', surface?: 'grammar' | 'vocabulary' | 'kanji') {
  return mount(SearchBox, { props: { modelValue, surface }, global: { stubs: { UiBaseIcon: true } } });
}

beforeEach(() => {
  vi.useFakeTimers();
  capture.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('SearchBox', () => {
  test('sends the trimmed text once typing stops', async () => {
    const wrapper = render();
    const input = wrapper.find('input');

    await input.setValue(' 勉');
    await input.setValue(' 勉強 ');
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();

    vi.advanceTimersByTime(300);
    expect(wrapper.emitted('update:modelValue')).toEqual([['勉強']]);
    expect(capture).toHaveBeenCalledWith('learn_searched', { surface: null, query: '勉強' });
  });

  test('sends at once on Enter', async () => {
    const wrapper = render();
    const input = wrapper.find('input');

    await input.setValue('eat');
    await input.trigger('keydown', { key: 'Enter' });

    expect(wrapper.emitted('update:modelValue')).toEqual([['eat']]);
  });

  test('clears with the button, which shows only with text', async () => {
    const wrapper = render('eat');
    expect(wrapper.find('button').exists()).toBe(true);

    await wrapper.find('button').trigger('click');

    expect(wrapper.emitted('update:modelValue')).toEqual([['']]);
    expect(wrapper.find('button').exists()).toBe(false);
  });

  test('follows the value it is given', async () => {
    const wrapper = render('eat');

    await wrapper.setProps({ modelValue: '' });

    expect(wrapper.find('input').element.value).toBe('');
  });
});
