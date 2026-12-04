// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, test } from 'vitest';
import { ref } from 'vue';
import TagInput from './TagInput.vue';

function render(initial: string[] = [], suggestions: string[] = []) {
  const tags = ref(initial);
  const wrapper = mount(TagInput, {
    props: {
      modelValue: tags.value,
      suggestions,
      'onUpdate:modelValue': (value: string[]) => {
        tags.value = value;
        wrapper.setProps({ modelValue: value });
      },
    },
    global: { stubs: { UiBaseIcon: true } },
    attachTo: document.body,
  });
  return { wrapper, tags, input: wrapper.get('input') };
}

describe('TagInput', () => {
  test('Enter, space and comma each turn the typed text into a tag', async () => {
    const { tags, input } = render();

    for (const [text, key] of [
      ['mining', 'Enter'],
      ['anime', ' '],
      ['nadeshiko', ','],
    ]) {
      await input.setValue(text);
      await input.trigger('keydown', { key });
    }

    expect(tags.value).toEqual(['mining', 'anime', 'nadeshiko']);
  });

  test('a pasted list is split on spaces and commas, skipping duplicates', async () => {
    const { tags, input } = render(['anime']);

    await input.trigger('paste', { clipboardData: { getData: () => 'mining, anime  nadeshiko' } });

    expect(tags.value).toEqual(['anime', 'mining', 'nadeshiko']);
  });

  test('Backspace on an empty box takes the last tag back for editing', async () => {
    const { tags, input } = render(['mining', 'anime']);

    await input.trigger('keydown', { key: 'Backspace' });

    expect(tags.value).toEqual(['mining']);
    expect((input.element as HTMLInputElement).value).toBe('anime');
  });

  test('offers matching existing tags and picks one with the keyboard', async () => {
    const { wrapper, tags, input } = render([], ['anime', 'mining', 'nadeshiko::anime']);

    await input.trigger('focus');
    await input.setValue('ani');
    expect(wrapper.findAll('[role="option"]').map((o) => o.text())).toEqual(['anime', 'nadeshiko::anime']);

    await input.trigger('keydown', { key: 'ArrowDown' });
    await input.trigger('keydown', { key: 'ArrowDown' });
    await input.trigger('keydown', { key: 'Enter' });

    expect(tags.value).toEqual(['nadeshiko::anime']);
  });

  test('the remove button drops that tag', async () => {
    const { wrapper, tags } = render(['mining', 'anime']);

    await wrapper.findAll('button')[0]!.trigger('click');

    expect(tags.value).toEqual(['anime']);
  });
});
