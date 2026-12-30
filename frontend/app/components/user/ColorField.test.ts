// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';

vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }));
const { default: ColorField } = await import('./ColorField.vue');

const field = (modelValue: string) => {
  const wrapper = mount(ColorField, {
    props: {
      label: 'Accent',
      open: true,
      modelValue,
      'onUpdate:modelValue': (value: string) => wrapper.setProps({ modelValue: value }),
    },
  });
  return wrapper;
};
const last = (wrapper: ReturnType<typeof field>) => wrapper.emitted('update:modelValue')?.at(-1)?.[0];

test('a code is taken when it is whole, with or without its #', async () => {
  const wrapper = field('#ff0000');
  const code = wrapper.get('[data-testid="color-code"]');
  await code.setValue('#12');
  expect(last(wrapper)).toBeUndefined();
  await code.setValue('12ABef');
  expect(last(wrapper)).toBe('#12abef');
});

test('the arrows move the colour', async () => {
  const wrapper = field('#ff0000');
  await wrapper.get('[data-testid="color-hue"]').trigger('keydown', { key: 'ArrowRight', shiftKey: true });
  expect(last(wrapper)).toBe('#ff2a00');
  await wrapper.get('[data-testid="color-shade"]').trigger('keydown', { key: 'ArrowDown' });
  expect(last(wrapper)).toBe('#fa2a00');
});

test('a colour that goes through black keeps its hue', async () => {
  const wrapper = field('#0000ff');
  const shade = wrapper.get('[data-testid="color-shade"]');
  for (let i = 0; i < 10; i++) await shade.trigger('keydown', { key: 'ArrowDown', shiftKey: true });
  expect(last(wrapper)).toBe('#000000');
  for (let i = 0; i < 10; i++) await shade.trigger('keydown', { key: 'ArrowUp', shiftKey: true });
  expect(last(wrapper)).toBe('#0000ff');
});
