// @vitest-environment happy-dom
import type {
  ModelTitles,
  SaidWordChange,
  SaidWordsOfTitle,
  VersionDifference,
} from '@brigadasos/nadeshiko-shared/saidWords';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { shallowRef } from 'vue';
import { studyI18n } from '../../../test/study-i18n';

const handleApiError = vi.fn();
vi.mock('~/utils/apiError', () => ({ handleApiError: (...given: unknown[]) => handleApiError(...given) }));
let kept = shallowRef<ModelTitles | null>(null);
vi.stubGlobal('useState', () => kept);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('useFormat', () => ({ formatNumber: String, formatPercent: String }));
vi.stubGlobal('useToastSuccess', vi.fn());

import { useModelTitles } from '~/composables/useModelTitles';
import SaidSentences from '../study/cards/SaidSentences.vue';
import WordsTitle from './WordsTitle.vue';

vi.stubGlobal('useModelTitles', useModelTitles);

const t = (key: string) => studyI18n.t(`adminWords.${key}`);
const word = (wordId: number, headword: string, gloss: string) => ({ wordId, headword, reading: null, gloss });
const GATE = word(1, '門', 'gate');
const THING = word(2, 'もの', 'because');
const doubt = (surface: string, more: Partial<SaidWordChange> = {}, sentences = 1): SaidWordChange => ({
  ...{ surface, before: GATE, now: THING, isName: false, byHand: false },
  sentences: Array.from({ length: sentences }, (_, i) => ({
    ...{ segmentId: i + 1, publicId: `s${i}`, start: 2, ja: `だ ${surface} ${i}`, translation: 'It is.' },
  })),
  ...more,
});

const difference = (surface: string): VersionDifference => ({
  ...{ surface, before: GATE, sentences: doubt(surface).sentences },
  says: [
    { version: 'v1', word: THING, isName: false, isDoubt: false },
    { version: 'v0', word: null, isName: true, isDoubt: true },
  ],
});

/** The server's side: what is chosen goes from the doubts, or from the differences, to the changes. */
let server: SaidWordsOfTitle;
let titles: ModelTitles;
let hold: Promise<void> | null;
let isBroken: boolean;
const chosen: unknown[] = [];
const ran: unknown[] = [];
vi.stubGlobal('$fetch', async (path: string, { body }: { body?: { to: unknown; places: unknown[] } } = {}) => {
  if (path.endsWith('/run')) {
    ran.push((body as unknown as { media: string[] }).media);
    titles.titles = titles.titles.map((title) => ({ ...title, state: 'waiting' }));
  }
  if (path.includes('/titles')) return structuredClone(titles);
  if (body) {
    chosen.push(body.to);
    await hold;
    if (isBroken) throw new Error('offline');
    const [first, ...rest] = server.doubts;
    if (server.comparison) server = { ...server, comparison: { ...server.comparison, differences: [] } };
    else if (first) server = { ...server, doubts: rest, changes: [...server.changes, { ...first, byHand: true }] };
  }
  return structuredClone(server);
});

let page: VueWrapper;
const at = (id: string) => page.find(`[data-testid="${id}"]`);
const doubts = () => page.findAll('[data-testid^="model-place-"]').map((one) => one.attributes('data-testid'));
async function show(tab: 'doubts' | null = 'doubts') {
  page = mount(WordsTitle, {
    props: { media: 'title' },
    global: {
      components: { StudyCardsSaidSentences: SaidSentences },
      stubs: {
        UiBaseIcon: true,
        NuxtLink: { template: '<a><slot /></a>' },
        StudyCardsChanged: {
          name: 'StudyCardsChanged',
          props: ['modelValue', 'q'],
          template: '<div data-testid="changed" />',
        },
        StudyCardsWordPicker: { name: 'StudyCardsWordPicker', props: ['open', 'card', 'move'], template: '<div />' },
      },
    },
  });
  await flushPromises();
  if (tab) await at(`model-tab-${tab}`).trigger('click');
}
const press = async (surface: string, what: string) => {
  await at(`model-place-${surface}`).find(`[data-testid="model-${what}"]`).trigger('click');
};

beforeEach(() => {
  vi.clearAllMocks();
  chosen.length = 0;
  ran.length = 0;
  hold = null;
  isBroken = false;
  kept = shallowRef(null);
  server = {
    ...{ version: 'v1', comparison: null },
    ...{ doubts: [doubt('もん', {}, 5), doubt('ロック', { now: null, isName: true })], changes: [doubt('さあ')] },
  };
  titles = {
    ...{ problem: 'unconnected', run: null, versions: [], decided: 0 },
    titles: [
      {
        ...{ publicId: 'title', title: 'Bocchi', japanese: 'ぼっち', coverUrl: '', state: 'read' as const },
        ...{ progress: 0, changes: 1, sentences: 100 },
      },
    ],
  };
});
afterEach(() => page.unmount());

test('shows each doubt with its sentences, the word of today and the one of the model', async () => {
  await show();
  expect(page.find('h1').text()).toBe('Bocchi');
  expect(at('model-state').exists()).toBe(false);
  expect(at('model-tab-doubts').text()).toContain('2');
  const first = at('model-place-もん');
  expect(first.findAll('li')).toHaveLength(3);
  expect(first.find('mark').text()).toBe('もん');
  expect(first.text()).toContain('gate');
  expect(first.text()).toContain('because');
  await first.find('[data-testid="study-said-all"]').trigger('click');
  expect(first.findAll('li')).toHaveLength(5);
  expect(at('model-place-ロック').text()).toContain(studyI18n.t('study.cards.changed.name'));

  await at('model-search').setValue('nothing');
  expect(doubts()).toEqual([]);
  await at('model-search').setValue('BECAUSE');
  expect(doubts()).toEqual(['model-place-もん']);
});

test('a doubt goes away at once, and what comes back does not bring the next one again', async () => {
  let release = () => {};
  hold = new Promise((done) => {
    release = done;
  });
  await show();
  await press('もん', 'doubt-change');
  expect(doubts()).toEqual(['model-place-ロック']);
  await press('ロック', 'doubt-keep');
  expect(doubts()).toEqual([]);
  expect(at('model-nothing').text()).toBe(t('noDoubts'));
  await flushPromises();
  // One after the other: the second waits for the first one to be kept.
  expect(chosen).toEqual(['v1']);

  const seen: number[] = [];
  const stop = vi.fn(() => seen.push(doubts().length));
  release();
  for (let i = 0; i < 12; i++) {
    await Promise.resolve();
    stop();
  }
  await flushPromises();
  expect(chosen).toEqual(['v1', 'before']);
  expect(Math.max(...seen)).toBe(0);
  expect(at('model-tab-changes').text()).toContain('3');
  expect(kept.value?.titles[0]).toMatchObject({ changes: 3 });
});

test('a doubt that could not be kept comes back', async () => {
  isBroken = true;
  await show();
  await press('ロック', 'doubt-change');
  await flushPromises();
  expect(doubts()).toEqual(['model-place-もん', 'model-place-ロック']);
  expect(handleApiError).toHaveBeenCalledWith('admin:said-word-failed', expect.any(Error));
});

test('another word can be given, looked for without how it was drawn out', async () => {
  server.doubts = [doubt('もんー')];
  await show();
  await press('もんー', 'other');
  const picker = page.findComponent({ name: 'StudyCardsWordPicker' });
  expect(picker.props()).toMatchObject({ open: true, card: { word: { headword: 'もん' } } });
  await picker.props('move')(word(9, '紋', 'crest'));
  expect(chosen).toEqual([9]);
  await flushPromises();
  expect(doubts()).toEqual([]);
});

test('what two versions read in another way is shown apart, and an admin says which one is right', async () => {
  await show();
  expect(at('model-tab-compare').exists()).toBe(false);
  page.unmount();

  server.comparison = { other: 'v0', differences: [difference('もん')] };
  await show();
  expect(at('model-tab-compare').text()).toContain('1');
  await at('model-tab-compare').trigger('click');
  expect(at('model-about').text()).toBe(studyI18n.t('adminWords.compareAbout', { used: 'V1', other: 'V0' }));
  const place = at('model-place-もん').text();
  for (const part of ['V1', 'もの', 'V0', studyI18n.t('study.cards.changed.name'), t('unsure')])
    expect(place).toContain(part);
  await at('model-search').setValue('nothing');
  expect(doubts()).toEqual([]);
  await at('model-search').setValue('because');

  await press('もん', 'right-v0');
  expect(at('model-nothing').text()).toBe(t('noDifferences'));
  await flushPromises();
  expect(chosen).toEqual(['v0']);
  expect(at('model-tab-doubts').text()).toContain('2');
});

test('opens on what was changed, or on the doubts when that is all there is, and says so when it was never read', async () => {
  await show(null);
  expect(at('changed').exists()).toBe(true);
  page.unmount();

  server.changes = [];
  await show(null);
  expect(doubts()).toHaveLength(2);
  page.unmount();

  server.doubts = [];
  titles.titles = titles.titles.map((title) => ({ ...title, state: 'unread' }));
  kept.value = null;
  await show(null);
  expect(at('model-nothing').text()).toBe(t('unreadAbout'));
  expect(at('model-state').text()).toBe(t('unread'));
  expect(at('models-problem').exists()).toBe(true);
  expect(at('model-run').attributes('disabled')).toBeDefined();
  page.unmount();

  titles.problem = null;
  kept.value = null;
  await show(null);
  await at('model-run').trigger('click');
  expect(ran).toEqual([['title']]);
  expect(at('model-state').text()).toBe(t('waiting'));
});
