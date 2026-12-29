// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { test, expect, vi } from 'vitest';
import { ref } from 'vue';
import { levels } from '@brigadasos/nadeshiko-shared/kanjiGrid';
import Kanji from '~/components/kanji/ProgressPanel.vue';
vi.mock('~/stores/anki', () => ({ ankiStore: () => ({ activeProfile: { id: 'a' }, profiles: [] }) }));
vi.mock('~/components/studio/KanjiDetail.vue', () => ({
  default: { props: ['glyph'], template: '<aside>{{glyph}}</aside>' },
}));
test('shows the latest snapshot and filters it without making new requests', async () => {
  const grid = { familiar: '', weak: '食', learning: '月', struggling: '' };
  const api = vi.fn().mockResolvedValue({
    days: [
      { day: '2026-12-01', grid },
      { day: '2026-12-03', grid: { ...grid, weak: '', familiar: '食' } },
    ],
    practice: {
      writing: { familiar: '', weak: '食', learning: '', struggling: '' },
      recognition: { ...grid, weak: '', learning: '食' },
    },
    index: [
      { character: '食', jlpt: 5, grade: 1, rank: 1 },
      { character: '月', jlpt: 5, grade: 1, rank: 2 },
    ],
    sources: ['anki', 'nadeshiko'],
  });
  const newDeck = ref(null);
  vi.stubGlobal('useNewDeck', () => newDeck);
  vi.stubGlobal('$fetch', api);
  vi.stubGlobal('useI18n', () => ({ t: (k: string) => k, locale: ref('es') }));
  vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
  vi.stubGlobal('userStore', () => ({ userId: 10 }));
  vi.stubGlobal('useLocalePath', () => String);
  vi.stubGlobal('useNadeshikoSdk', () => ({}));
  vi.stubGlobal('useMediaName', () => ({ mediaName: String }));
  const page = mount(Kanji, { global: { stubs: { NuxtLink: true, UiBaseIcon: true, MediaCover: true } } });
  await flushPromises();
  expect(page.find('option[value=nadeshiko]').text()).toBe('study.title');
  expect(page.find('[data-level=familiar]').text()).toBe('食');
  expect(page.find('[data-level=weak]').exists()).toBe(false);
  expect(page.get('[data-testid=progress-familiar]').attributes('style')).toContain('50%');
  expect(page.get('[data-testid=progress-learning]').attributes('style')).toContain('50%');
  expect(page.get('[data-testid=progress-learning-count]').text()).toBe('+1');
  await page.find('input[type=search]').setValue('食事');
  expect(page.findAll('.tiles button')).toHaveLength(1);
  const skill = page.get('[data-testid=kanji-skill]');
  await skill.setValue('writing');
  expect(page.get('[data-level=weak]').text()).toBe('食');
  await skill.setValue('recognition');
  expect(page.get('[data-level=learning]').text()).toBe('食');
  await page.get('[data-testid=study-visible-kanji]').trigger('click');
  expect(newDeck.value).toMatchObject({ source: { kanji: { characters: '食', skill: 'recognition' } } });
  await skill.setValue('vocabulary');
  await page.find('.tiles button').trigger('click');
  expect(page.find('aside').text()).toBe('食');
  await page.setProps({ selection: { label: 'N5', glyphs: ['食', '月'] } });
  expect(page.find('.tiles').exists()).toBe(false);
  expect(page.vm.annotations?.get('食')?.state).toBe('familiar');
  expect(page.vm.annotations?.get('月')?.state).toBe('learning');
  await page.findAll('.pill')[levels.indexOf('weak')]!.trigger('click');
  expect(page.vm.annotations?.size).toBe(0);
  await page.setProps({ selection: undefined });
  expect(page.find('.tiles').exists()).toBe(true);
  expect(api).toHaveBeenCalledTimes(1);
  page.unmount();
  vi.unstubAllGlobals();
});

test('launches a Kanken level directly with earlier levels as previous', async () => {
  const api = vi.fn().mockResolvedValue({
    days: [{ day: '2026-12-03', grid: { familiar: '', learning: '木', weak: '', struggling: '' } }],
    practice: {
      writing: { familiar: '', learning: '木', weak: '', struggling: '' },
      recognition: { familiar: '', learning: '', weak: '', struggling: '' },
    },
    index: [
      { character: '木', kanken: '10級', jlpt: 5, grade: 1, rank: 1 },
      { character: '日', kanken: '10級', jlpt: 5, grade: 1, rank: 2 },
      { character: '明', kanken: '9級', jlpt: 4, grade: 2, rank: 3 },
      { character: '林', kanken: '9級', jlpt: 4, grade: 1, rank: 4 },
    ],
  });
  const newDeck = ref(null);
  vi.stubGlobal('useNewDeck', () => newDeck);
  vi.stubGlobal('$fetch', api);
  vi.stubGlobal('useI18n', () => ({ t: (k: string) => k, locale: ref('es') }));
  vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
  vi.stubGlobal('userStore', () => ({ userId: 10 }));
  vi.stubGlobal('useLocalePath', () => String);
  vi.stubGlobal('useNadeshikoSdk', () => ({}));
  vi.stubGlobal('useMediaName', () => ({ mediaName: String }));
  const page = mount(Kanji, {
    props: { grouping: 'kanken' },
    global: { stubs: { NuxtLink: true, UiBaseIcon: true, MediaCover: true } },
  });
  try {
    await flushPromises();
    expect(page.get('[data-testid=progress-learning]').attributes('style')).toContain('50%');
    expect(page.get('[data-testid=progress-learning-count]').text()).toBe('+1');
    await page.get('[data-testid="study-group-9級"]').trigger('click');
    expect(newDeck.value).toEqual({
      source: {
        kanji: {
          characters: '明林',
          name: 'kanjiIndex.byKanken 9級',
          skill: 'writing',
          unit: 'word',
          previous: '木日',
        },
      },
    });
  } finally {
    page.unmount();
    vi.unstubAllGlobals();
  }
});

test('launches a trouble-spots deck prioritizing struggling over weak kanji', async () => {
  const api = vi.fn().mockResolvedValue({
    days: [{ day: '2026-12-03', grid: { familiar: '日', learning: '', weak: '木林', struggling: '森' } }],
    practice: {
      writing: { familiar: '日', learning: '', weak: '木', struggling: '森' },
      recognition: { familiar: '日木林森', learning: '', weak: '', struggling: '' },
    },
    index: [
      { character: '日', kanken: '10級', jlpt: 5, grade: 1, rank: 1 },
      { character: '木', kanken: '10級', jlpt: 5, grade: 1, rank: 2 },
      { character: '林', kanken: '10級', jlpt: 5, grade: 1, rank: 3 },
      { character: '森', kanken: '10級', jlpt: 5, grade: 1, rank: 4 },
    ],
  });
  const newDeck = ref(null);
  vi.stubGlobal('useNewDeck', () => newDeck);
  vi.stubGlobal('$fetch', api);
  vi.stubGlobal('useI18n', () => ({ t: (k: string) => k, locale: ref('es') }));
  vi.stubGlobal('useFormat', () => ({ formatNumber: String }));
  vi.stubGlobal('userStore', () => ({ userId: 10 }));
  vi.stubGlobal('useLocalePath', () => String);
  vi.stubGlobal('useNadeshikoSdk', () => ({}));
  vi.stubGlobal('useMediaName', () => ({ mediaName: String }));
  const page = mount(Kanji, {
    props: { grouping: 'kanken' },
    global: { stubs: { NuxtLink: true, UiBaseIcon: true, MediaCover: true } },
  });
  try {
    await flushPromises();
    const troubleBtn = page.get('[data-testid=study-trouble-kanji]');
    await troubleBtn.trigger('click');
    expect(newDeck.value).toEqual({
      source: {
        kanji: {
          characters: '森木林',
          name: 'myKanji.troubleDeck',
          skill: 'writing',
          unit: 'word',
        },
      },
    });
    // Switching to recognition (where all kanji are familiar) hides the trouble CTA.
    await page.get('[data-testid=kanji-skill]').setValue('recognition');
    expect(page.find('[data-testid=study-trouble-kanji]').exists()).toBe(false);
    // Switching to writing surfaces only writing trouble spots (struggling before weak).
    await page.get('[data-testid=kanji-skill]').setValue('writing');
    await page.get('[data-testid=study-trouble-kanji]').trigger('click');
    expect(newDeck.value).toEqual({
      source: {
        kanji: {
          characters: '森木',
          name: 'myKanji.troubleDeck',
          skill: 'writing',
          unit: 'word',
        },
      },
    });
  } finally {
    page.unmount();
    vi.unstubAllGlobals();
  }
});
