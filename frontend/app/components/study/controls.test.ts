// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { defineComponent, reactive, ref } from 'vue';
import { studyStubs } from '../../../test/study-components';
import { studyI18n } from '../../../test/study-i18n';
import Nav from './Nav.vue';
import SelectOther from './SelectOther.vue';

const locale = ref('');
const route = reactive({ path: '/study' });
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useLocalePath', () => (path: string) => `${locale.value}${path}`);
vi.stubGlobal('useRoute', () => route);
enableAutoUnmount(afterEach);

describe('the tabs', () => {
  const tabs = (path: string, language = '') => {
    route.path = path;
    locale.value = language;
    return mount(Nav, { global: { stubs: studyStubs } });
  };
  const current = (path: string, language?: string) =>
    tabs(path, language)
      .findAll('[aria-current="page"]')
      .map((one) => one.text());

  test('are the four pages, in the language of the reader', () => {
    const page = tabs('/es/study', '/es');
    expect(page.findAll('a').map((one) => [one.text(), one.attributes('href')])).toEqual([
      ['Study', '/es/study'],
      ['Browse', '/es/study/cards'],
      ['Stats', '/es/study/stats'],
      ['Settings', '/es/study/settings'],
    ]);
  });

  test('say which one it is, however its address is written', () => {
    expect([current('/study'), current('/study/cards'), current('/study/stats/')]).toEqual([
      ['Study'],
      ['Browse'],
      ['Stats'],
    ]);
    expect([current('/pt-br/study/settings', '/pt-BR'), current('/pt-BR/study', '/pt-BR')]).toEqual([
      ['Settings'],
      ['Study'],
    ]);
  });

  test('the pages that the first one leads to are part of it', () => {
    for (const path of ['/study/import', '/study/listen']) expect(current(path)).toEqual(['Study']);
    expect(current('/study/nothing')).toEqual([]);
  });
});

describe('a menu where something else can be typed', () => {
  const OPTIONS = [
    { value: 0, label: 'Never' },
    { value: 10, label: '10' },
  ];
  const model = ref(10);
  /** The button of the menu, as a reader without a mouse has it. */
  const Menu = defineComponent({
    props: ['modelValue', 'options', 'name', 'testId'],
    emits: ['update:modelValue'],
    template: `<button :data-testid="testId">{{ options.find(({ value }) => value === modelValue)?.label }}</button>
      <i v-for="one in options" :key="one.value" :data-value="one.value" @click="$emit('update:modelValue', one.value)">{{ one.label }}</i>`,
  });
  const read = (typed: string) => (/^\d+$/.test(typed) && Number(typed) <= 60 ? Number(typed) : null);
  function open() {
    const Around = defineComponent({
      components: { SelectOther },
      setup: () => ({ model, options: OPTIONS, read }),
      template:
        '<SelectOther v-model="model" name="Rest" :options="options" :read="read" unit="cards" test-id="rest" />',
    });
    return mount(Around, { attachTo: document.body, global: { stubs: { StudySelect: Menu } } });
  }
  type Page = ReturnType<typeof open>;
  const field = (page: Page) => page.find<HTMLInputElement>('[data-testid="rest-other"]');
  const menu = (page: Page) => page.find('[data-testid="rest"]');
  async function other(page: Page, typed: string) {
    await page.get('[data-value="other"]').trigger('click');
    await flushPromises();
    await field(page).setValue(typed);
  }
  beforeEach(() => {
    model.value = 10;
  });

  test('one of the usual ones is chosen as in any menu', async () => {
    const page = open();
    expect(page.findAll('i').map((one) => one.text())).toEqual(['Never', '10', 'Other…']);
    await page.get('[data-value="0"]').trigger('click');
    expect([model.value, field(page).exists()]).toEqual([0, false]);
  });

  test('the last one gives a field with what there is, ready to be written over', async () => {
    const page = open();
    await page.get('[data-value="other"]').trigger('click');
    await flushPromises();
    expect([field(page).element.value, model.value]).toEqual(['10', 10]);
    expect(document.activeElement).toBe(field(page).element);
    expect(page.text()).toBe('cards');
  });

  test('what is typed is saved, and Enter goes back to the menu without opening it', async () => {
    const page = open();
    await page.get('[data-value="other"]').trigger('click');
    await flushPromises();
    field(page).element.value = '35';
    await field(page).trigger('input');
    expect(model.value).toBe(10);
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    field(page).element.dispatchEvent(enter);
    await flushPromises();
    // The key would press the button that has the focus next.
    expect([model.value, enter.defaultPrevented]).toEqual([35, true]);
    expect(document.activeElement).toBe(menu(page).element);
  });

  test('what cannot be is said, and is not saved', async () => {
    const page = open();
    await other(page, '61');
    expect([model.value, field(page).attributes('aria-invalid')]).toEqual([10, 'true']);
    await field(page).setValue('60');
    expect([model.value, field(page).exists()]).toEqual([60, false]);
  });

  test('leaving it without a change keeps what there was', async () => {
    const page = open();
    await page.get('[data-value="other"]').trigger('click');
    await flushPromises();
    await field(page).trigger('blur');
    expect([model.value, field(page).exists(), menu(page).exists()]).toEqual([10, false, true]);
  });
});
