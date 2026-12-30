// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { expect, test, vi } from 'vitest';
import { computed, ref } from 'vue';
import { importedByNuxt, studyComponents, studyStubs } from '../../../../test/study-components';
import { settings, summary } from '../../../../test/study-fixtures';
import { studyI18n } from '../../../../test/study-i18n';
import * as studyChoices from '~/composables/useStudyChoices';
import type { StudyOptions } from '~/utils/study';
import Scene from './Scene.vue';

const overview = ref<ReturnType<typeof summary> | null>(null);
vi.mock('~/composables/useStudy', () => ({ useStudy: () => ({ summary: overview }) }));
importedByNuxt(studyChoices);
vi.stubGlobal('computed', computed);
vi.stubGlobal('useI18n', () => studyI18n);
vi.stubGlobal('useFormat', () => ({ formatNumber: String, formatPercent: String }));
vi.stubGlobal('useLocalePath', () => (path: string) => path);
vi.stubGlobal('useOwnWays', () => null);
vi.stubGlobal('useCardTemplates', () => ({ offered: [], templateOf: () => null }));
vi.stubGlobal('useContentRating', () => ({ shouldBlur: () => false }));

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

test('the scenes are at their level, without Plus too, and they can prefer others', async () => {
  for (const plus of [true, false]) {
    const page = open(plus);
    expect(page.now()).toBe('best');
    expect(page.names()).toEqual([
      'At your level',
      'A new one each time',
      'From my shows first',
      'Always the same one',
    ]);
    await page.choose(1);
    expect(page.saved()).toEqual([{ options: { scenes: 'new' } }]);
    expect(page.note().exists()).toBe(false);
  }
});
