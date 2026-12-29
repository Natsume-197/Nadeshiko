// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import { studyI18n, studyI18nPlugin } from '../../../test/study-i18n';
import KanaCard from './KanaCard.vue';

vi.stubGlobal('useI18n', () => studyI18n);
const exercise = {
  kana: true,
  character: 'し',
  skill: 'recognition' as const,
  meanings: [],
  readings: ['shi', 'si'],
  strokes: ['M1 2L5 6'],
  numbers: [],
  level: null,
  strokeCount: 1,
  similar: [{ character: 'つ', meaning: 'tsu' }],
};
const global = { plugins: [studyI18nPlugin], stubs: { KanjiStrokes: true } };

test('checks the romaji typed, shows the answer, and answers with the check', async () => {
  const card = mount(KanaCard, { props: { exercise, revealed: false }, global });
  expect(card.text()).toContain('し');
  expect(card.get('[data-testid=kana-check]').attributes('disabled')).toBeDefined();
  await card.get('[data-testid=kana-answer]').setValue(' SI ');
  await card.get('form').trigger('submit');
  expect(card.emitted('reveal')).toHaveLength(1);
  await card.setProps({ revealed: true });
  expect(card.get('[data-testid=kana-romaji]').text()).toBe('shi · si');
  expect(card.get('[role=status]').attributes('data-result')).toBe('right');
  expect(card.get('[data-testid=kana-similar]').text()).toContain('つ');
  await card.get('[data-testid=kana-next]').trigger('click');
  expect(card.emitted('answer')).toEqual([[true]]);
});

test('a wrong answer says what they typed and answers as not known', async () => {
  const card = mount(KanaCard, { props: { exercise, revealed: false }, global });
  await card.get('[data-testid=kana-answer]').setValue('tsu');
  await card.get('form').trigger('submit');
  await card.setProps({ revealed: true });
  expect(card.get('[role=status]').text()).toBe('You typed “tsu”');
  await card.get('[data-testid=kana-next]').trigger('click');
  expect(card.emitted('answer')).toEqual([[false]]);
});

test('turned without typing, it leaves the answer to the buttons', async () => {
  const card = mount(KanaCard, { props: { exercise, revealed: true }, global });
  expect(card.find('[role=status]').exists()).toBe(false);
  expect(card.find('[data-testid=kana-next]').exists()).toBe(false);
});
