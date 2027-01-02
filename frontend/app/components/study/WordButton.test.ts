// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, test, vi } from 'vitest';
import { reactive, ref } from 'vue';
import { studyI18n } from '../../../test/study-i18n';
import { useStudySourceName } from '~/composables/useStudySourceName';
import type { WordStateInfo } from '~/composables/useVocabulary';
import { useWordPlace } from '~/composables/useWordPlace';
import WordButton from './WordButton.vue';
import WordMenu from './WordMenu.vue';

const wordStates = ref<Record<number, WordStateInfo>>({});
const user = reactive({ isLoggedIn: true });
const asked: unknown[] = [];
const chosen: unknown[] = [];
const logins = vi.fn();
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useMediaName', () => ({ mediaName: () => '' }));
vi.stubGlobal('useStudySourceName', useStudySourceName);
vi.stubGlobal('useWordPlace', useWordPlace);
vi.stubGlobal('userStore', () => user);
vi.stubGlobal('useVocabulary', () => ({ wordStates, loadWordState: (...args: unknown[]) => void asked.push(args) }));
vi.stubGlobal('useStudyWords', () => ({
  signedIn: () => user.isLoggedIn || (logins(), false),
  choose: async (...args: unknown[]) => void chosen.push(args),
}));
vi.stubGlobal(
  'useLocalePath',
  () => (to: { path: string; query: Record<string, string> }) => `${to.path}?${new URLSearchParams(to.query)}`,
);

const CARD: WordStateInfo = {
  state: 'learning',
  manual: false,
  card: '1:たべる:reading',
  deck: 'JLPT N5',
  dueIn: 1,
};
const WORD = { wordId: 1, headword: '食べる', reading: 'たべる', segment: 'scene-1' };

function render() {
  const page = mount(WordButton, {
    props: { ...WORD, where: 'word-card', size: 'card' as const },
    global: {
      components: { StudyWordMenu: WordMenu },
      stubs: { NuxtLink: { props: ['to'], template: '<a :href="to" @click.prevent><slot /></a>' } },
    },
  });
  const button = page.get('[data-testid="word-state-button"]');
  return {
    page,
    button,
    label: () => button.attributes('aria-label'),
    menu: () => page.findAll('[role="menuitem"]').map((item) => item.text()),
  };
}

beforeEach(() => {
  wordStates.value = {};
  user.isLoggedIn = true;
  for (const list of [asked, chosen]) list.length = 0;
  logins.mockClear();
});

test('one button says how the word stands and where it is studied', async () => {
  const { page, label } = render();
  expect(label()).toBe('Do you know this word?');
  for (const [info, says] of [
    [{ state: 'mastered', manual: true }, 'Mastered'],
    [{ state: 'mature', manual: false }, 'Mature'],
    [CARD, 'Learning · JLPT N5 · tomorrow'],
    [{ state: 'new', manual: false, app: 'wanikani' }, 'New · WaniKani'],
    [
      { state: 'suspended', manual: false, card: CARD.card, deck: 'JLPT N5', paused: true },
      'Suspended · JLPT N5 · suspended',
    ],
    [{ state: 'ignored', manual: true }, 'Ignored'],
  ] as Array<[WordStateInfo, string]>) {
    wordStates.value = { 1: info };
    await page.vm.$nextTick();
    expect(label()).toBe(says);
  }
});

test('its menu does what the reader chooses, with the scene on screen', async () => {
  const { page, button, menu } = render();
  await button.trigger('click');
  expect(menu()).toEqual(['I know it', 'Ignore it', 'Study it']);
  await page.get('[data-testid="word-menu-study"]').trigger('click');
  await flushPromises();
  expect(chosen).toEqual([['study', WORD, undefined, 'word-card']]);
  expect(page.emitted('chosen')).toEqual([['study']]);
  expect(menu()).toEqual([]);
});

test('a word that is studied can be left, or its card seen', async () => {
  wordStates.value = { 1: CARD };
  const { page, button, menu } = render();
  await button.trigger('click');
  expect(menu()).toEqual(['I know it', 'Ignore it', 'Stop studying itJLPT N5', 'See its card']);
  const card = page.get('[data-testid="word-menu-card"]');
  expect(card.attributes('href')).toBe(`/srs/cards?${new URLSearchParams({ card: '1:たべる:reading' })}`);
  await card.trigger('click');
  expect(menu()).toEqual([]);
});

test('one that comes with a deck of their Anki leads to its card there, and gets no other here', async () => {
  wordStates.value = { 1: { state: 'learning', manual: false, anki: 'anki:77', deck: 'Mining' } };
  const { button, label, menu } = render();
  expect(label()).toBe('Learning · Mining');
  await button.trigger('click');
  expect(menu()).toEqual(['I know it', 'Ignore it', 'See its cardMining']);
});

test('signed out, it asks to sign in, and says nothing of whoever was here before', async () => {
  user.isLoggedIn = false;
  wordStates.value = { 1: CARD };
  const { button, label, menu } = render();
  expect(label()).toBe('Do you know this word?');
  await button.trigger('click');
  expect(logins).toHaveBeenCalledOnce();
  expect(menu()).toEqual([]);
});

test('asks for each word it shows, and again for one it knew or after signing in', async () => {
  user.isLoggedIn = false;
  wordStates.value = { 1: CARD };
  const { page } = render();
  asked.length = 0;
  user.isLoggedIn = true;
  await page.vm.$nextTick();
  await page.setProps({ wordId: 2 });
  expect(asked).toEqual([
    [1, true],
    [2, false],
  ]);
});
