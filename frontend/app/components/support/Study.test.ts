// @vitest-environment happy-dom
import { existsSync } from 'node:fs';
import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';

const locale = ref('en');
/** What the demo does by itself, for the test to do. */
let step = () => {};
const stopLoop = vi.fn();
const play = vi.fn();
const hush = vi.fn();
vi.stubGlobal('useI18n', () => ({
  t: (k: string, p?: Record<string, unknown>) => (p ? `${k}(${JSON.stringify(p)})` : k),
  locale,
}));
vi.stubGlobal('useFormat', () => ({ formatNumber: String, formatPercent: String }));
vi.stubGlobal('useDemoLoop', (_box: unknown, next: () => void) => {
  step = next;
  return { stop: stopLoop };
});
vi.stubGlobal('useSceneAudio', () => ({ playing: ref(false), play, stop: hush }));

import Study from './Study.vue';
import StudyEpisode from './StudyEpisode.vue';
import StudyScenes from './StudyScenes.vue';

const render = (what: typeof Study | typeof StudyScenes | typeof StudyEpisode) => {
  const it = mount(what, {
    global: {
      stubs: {
        UiBaseIcon: true,
        SupportStudyScenes: true,
        SupportStudyEpisode: true,
        'i18n-t': { props: ['keypath'], template: '<h2>{{ keypath }}<slot name="accent" /></h2>' },
      },
    },
  });
  const at = (id: string) => it.get(`[data-testid="support-study-${id}"]`);
  const all = (id: string) => it.findAll(`[data-testid="support-study-${id}"]`);
  return { it, at, all };
};
beforeEach(() => {
  locale.value = 'en';
  vi.clearAllMocks();
});

describe('SupportStudy', () => {
  test('a card is answered as in the study area, says when it comes back and gives way to the next', async () => {
    const { it, at, all } = render(Study);
    for (const image of it.findAll('img')) expect(existsSync(`public${image.attributes('src')}`)).toBe(true);
    expect(at('word').text()).toBe('勇気');
    expect(all('answer')).toHaveLength(0);
    await at('reveal').trigger('click');
    expect(at('answer').text()).toContain('support.study.words.courage');
    await at('knew').trigger('click');
    expect(at('back').text()).toBe('support.study.card.days');
    expect(at('word').text()).toBe('師匠');
    expect(all('answer')).toHaveLength(0);

    await at('reveal').trigger('click');
    expect(at('back').text()).toBe('');
    await at('failed').trigger('click');
    expect(at('back').text()).toBe('support.study.card.minutes');
    expect(at('word').text()).toBe('百発百中');
    await at('reveal').trigger('click');
    await at('knew').trigger('click');
    expect(at('word').text()).toBe('勇気');
  });
});

describe('SupportStudyScenes', () => {
  const lit = (all: ReturnType<typeof render>['all']) => all('tile').filter((tile) => tile.classes('is-on')).length;

  test('every word lights up its scenes, and puts them out again', async () => {
    const { at, all } = render(StudyScenes);
    expect(all('tile')).toHaveLength(6);
    expect(lit(all)).toBe(2);
    await at('word-super').trigger('click');
    expect(lit(all)).toBe(4);
    expect(at('understood').text()).toBe('support.study.scenes.understood({"count":4,"total":6})');
    expect(stopLoop).toHaveBeenCalled();
    await at('word-nickname').trigger('click');
    expect(lit(all)).toBe(2);
    expect(at('word-nickname').attributes('aria-pressed')).toBe('false');
  });

  test('by itself it learns the words one by one and starts again', async () => {
    const { it, all } = render(StudyScenes);
    const seen: number[] = [];
    for (let i = 0; i < 4; i++) {
      step();
      await it.vm.$nextTick();
      seen.push(lit(all));
    }
    expect(seen).toEqual([4, 6, 0, 2]);
  });
});

describe('SupportStudyEpisode', () => {
  test('a word shows the scene of the episode where it is said, and sounds', async () => {
    const { at, all } = render(StudyEpisode);
    expect(at('screen').get('img.is-on').attributes('src')).toContain('/5/');
    await all('episode-word')[2]?.trigger('click');
    expect(at('screen').text()).toContain('お姉ちゃんの意地悪');
    expect(play).toHaveBeenCalledWith(expect.stringMatching(/\/5\/\w+\.mp3$/));
    expect(stopLoop).toHaveBeenCalled();
  });

  test('another episode brings its own words, in silence', async () => {
    const { at, all } = render(StudyEpisode);
    await at('episode-6').trigger('click');
    expect(all('episode-word')[0]?.text()).toContain('路上ライブ');
    expect(at('screen').text()).toContain('路上ライブ');
    expect(hush).toHaveBeenCalled();
    expect(play).not.toHaveBeenCalled();
  });

  test('by itself it goes through the words and on to the next episode', async () => {
    const { it, at } = render(StudyEpisode);
    for (let i = 0; i < 3; i++) step();
    await it.vm.$nextTick();
    expect(at('episode-6').attributes('aria-pressed')).toBe('true');
    expect(play).not.toHaveBeenCalled();
  });
});

test('has no meanings in Japanese', () => {
  locale.value = 'ja';
  for (const what of [StudyScenes, StudyEpisode]) {
    expect(render(what).it.text()).not.toMatch(/support\.study\.(words|lines)\./);
  }
});
