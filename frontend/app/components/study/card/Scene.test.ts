// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { beforeEach, expect, test, vi } from 'vitest';
import { computed, ref } from 'vue';
import { importedByNuxt, studyComponents, studyStubs } from '../../../../test/study-components';
import { settings, summary } from '../../../../test/study-fixtures';
import { studyI18n } from '../../../../test/study-i18n';
import * as sceneChoices from '~/composables/useSceneChoices';
import * as studyChoices from '~/composables/useStudyChoices';
import type { StudyOptions } from '~/utils/study';
import Scene from './Scene.vue';

const overview = ref<ReturnType<typeof summary> | null>(null);
vi.mock('~/composables/useStudy', () => ({ useStudy: () => ({ summary: overview }) }));
importedByNuxt(sceneChoices, studyChoices);
vi.stubGlobal('computed', computed);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({ formatNumber: String, formatPercent: String }));
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('useOwnWays', () => null);
vi.stubGlobal('useCardTemplates', () => ({ offered: [], templateOf: () => null }));
vi.stubGlobal('useContentRating', () => ({ shouldBlur: () => false }));
const capture = vi.fn();
vi.stubGlobal('usePostHog', () => ({ capture }));

function open(plus: boolean, scenes: StudyOptions['scenes'] = 'best') {
  overview.value = summary({ plus });
  const now = settings();
  const page = mount(Scene, {
    props: { settings: { ...now, options: { ...now.options, scenes } }, card: null },
    global: { components: studyComponents, stubs: { ...studyStubs, StudyCardTiles: true } },
  });
  const menu = page.get<HTMLSelectElement>('[data-testid="study-set-scenes"]');
  return {
    now: () => menu.attributes('data-value'),
    names: () => menu.findAll('option').map((one) => one.text()),
    async choose(at: number) {
      menu.element.selectedIndex = at;
      await menu.trigger('change');
    },
    saved: () => page.emitted('save')?.map(([patch]) => patch) ?? [],
    note: () => page.find('[data-testid="study-plus-note"]'),
  };
}
beforeEach(() => capture.mockClear());

test('with Plus the scenes are at their level, and they can prefer others', async () => {
  const page = open(true);
  expect(page.now()).toBe('best');
  expect(page.names()).toEqual(['At your level', 'A new one each time', 'From my shows first', 'Always the same one']);
  await page.choose(1);
  expect(page.saved()).toEqual([{ options: { scenes: 'new' } }]);
  expect(page.note().exists()).toBe(false);
});

test('without Plus the one of their level says that it is part of it when pressed, and nothing changes', async () => {
  const page = open(false);
  expect(page.now()).toBe('new');
  expect(page.names()[0]).toBe('At your level (Plus)');
  await page.choose(0);
  expect(page.saved()).toEqual([]);
  expect(page.note().text()).toContain('“At your level” is part of Plus');
  expect(page.note().text()).toContain('your first 10 cards look for a sentence');
  expect(capture).toHaveBeenCalledExactlyOnceWith('plus_cta_shown', {
    placement: 'study_card_scene',
    feature: 'study_scenes',
  });

  // The rest is theirs to choose.
  await page.choose(2);
  expect(page.saved()).toEqual([{ options: { scenes: 'mine' } }]);
  expect(page.note().exists()).toBe(false);
});
