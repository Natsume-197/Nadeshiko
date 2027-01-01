// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import { studyI18n } from '../../../../test/study-i18n';
import type { DeckCard } from '~/utils/ankiDeck';

vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useIsDark', () => ref(false));

import Card from './Card.vue';

enableAutoUnmount(afterEach);
const KEPT = 'nd-anki-unfinished:7';
beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => void vi.useRealTimers());

const card = (key: string) =>
  ({
    key,
    front: `front ${key}`,
    back: 'back',
    bodyClass: 'card',
    sounds: { q: [], a: [] },
    styles: '',
    folder: '/d/pass/',
    schedule: { reps: 1 },
  }) as unknown as DeckCard;

/** The frame says what the card does: here, whatever the test wants. */
const Frame = {
  name: 'CardFrame',
  props: ['src', 'side', 'ahead'],
  emits: ['shown', 'failed', 'ready', 'reveal'],
  methods: { focus() {}, press() {} },
  template: '<i class="frame" />',
};
const show = (key: string, idle = false, more: { revealed?: boolean; looking?: boolean } = {}) => {
  const page = mount(Card, {
    props: { card: card(key), revealed: false, label: 'Card', next: [], reader: 7, idle, ...more },
    global: { stubs: { CardFrame: Frame, CardStage: { template: '<div><slot /></div>' } } },
  });
  const frame = () => page.findComponent({ name: 'CardFrame' });
  const trouble = () => page.find('[data-testid="anki-deck-trouble"]');
  return { page, frame, trouble };
};

test('a card that stops the page is not drawn the next time, unless the reader wants', async () => {
  // The page freezes: nothing after the first drawing runs, and the browser closes it.
  show('5');
  expect(localStorage.getItem(KEPT)).toBe('["5"]');

  const { page, frame, trouble } = show('5');
  expect(frame().exists()).toBe(false);
  expect(trouble().text()).toContain('stopped the page');
  await page.find('[data-testid="anki-deck-leave"]').trigger('click');
  expect(page.emitted('leave')).toHaveLength(1);

  await trouble().find('button').trigger('click');
  expect(frame().exists()).toBe(true);
  frame().vm.$emit('shown');
  vi.advanceTimersByTime(1_000);
  expect(localStorage.getItem(KEPT)).toBeNull();
});

test('one that stops it with its answer is remembered too', async () => {
  const { page, frame } = show('5');
  frame().vm.$emit('shown');
  vi.advanceTimersByTime(1_000);
  await page.setProps({ revealed: true });
  expect(localStorage.getItem(KEPT)).toBe('["5"]');
});

test('going on to the next card, or away, leaves nothing behind', async () => {
  const { page, frame } = show('5');
  frame().vm.$emit('shown');
  await page.setProps({ card: card('6') });
  expect(localStorage.getItem(KEPT)).toBe('["6"]');
  document.dispatchEvent(new Event('visibilitychange'));
  expect(localStorage.getItem(KEPT)).toBeNull();
  await page.setProps({ card: card('8') });
  page.unmount();
  expect(localStorage.getItem(KEPT)).toBeNull();
});

test('the pictures of the next cards come before, unless they are in another folder', async () => {
  const next = [
    { ...card('6'), front: '<img src="b.webp">' },
    { ...card('7'), front: '<img src="c.webp">', folder: '/d/other/' },
  ];
  const { page, frame } = show('5');
  await page.setProps({ next });
  expect(frame().props('ahead')).toEqual(['b.webp']);
});

test('one that is only here says that they can go on without it, and not that Anki has it', async () => {
  const texts = [];
  for (const theirs of [{ rules: {} }, {}]) {
    localStorage.setItem(KEPT, '["5"]');
    const { page } = show('5');
    await page.setProps({ card: { ...card('5'), ...theirs } });
    texts.push(page.get('[data-testid="anki-deck-leave"]').text());
  }
  expect(texts).toEqual(['Leave it for Anki', 'Go on without it']);
});

test('after a stopped card the next one comes as always', async () => {
  localStorage.setItem(KEPT, '["5"]');
  const { page, frame, trouble } = show('5');
  await page.setProps({ card: card('6') });
  expect([frame().exists(), trouble().exists()]).toEqual([true, false]);
  expect(JSON.parse(localStorage.getItem(KEPT) ?? '')).toEqual(['5', '6']);
});

test('one that is only looked at has both sides, from the beginning, and nowhere to leave it for', async () => {
  localStorage.setItem(KEPT, '["6"]');
  const { page, frame, trouble } = show('5', false, { revealed: true, looking: true });
  expect(frame().props('side')).toMatchObject({ html: 'back', back: false });
  expect(show('7', false, { revealed: true }).frame().props('side')).toMatchObject({ html: 'back', back: true });
  await page.setProps({ card: card('6') });
  expect(trouble().exists()).toBe(true);
  expect(page.find('[data-testid="anki-deck-leave"]').exists()).toBe(false);
});

test('while another kind of card is on the table it is nobody’s turn', async () => {
  const { page, frame, trouble } = show('5', true);
  expect([frame().exists(), localStorage.getItem(KEPT)]).toEqual([true, null]);
  const first = frame().element;
  frame().vm.$emit('failed', 'broken');
  await page.vm.$nextTick();
  expect(trouble().exists()).toBe(false);

  // Its turn comes, with a page that is not in pieces.
  await page.setProps({ idle: false });
  expect([frame().element === first, trouble().exists(), localStorage.getItem(KEPT)]).toEqual([false, false, '["5"]']);
  frame().vm.$emit('shown');
  await page.setProps({ idle: true });
  expect(localStorage.getItem(KEPT)).toBeNull();
});

test('one that stopped the page says so only on its turn', async () => {
  localStorage.setItem(KEPT, '["5"]');
  const { page, frame, trouble } = show('5', true);
  expect([frame().exists(), trouble().exists()]).toEqual([true, false]);
  await page.setProps({ idle: false });
  expect([frame().exists(), trouble().text()]).toEqual([false, expect.stringContaining('stopped the page')]);
});

test('a storage that is full or broken only costs the warning', () => {
  localStorage.setItem(KEPT, '{');
  expect(show('5').frame().exists()).toBe(true);
});
