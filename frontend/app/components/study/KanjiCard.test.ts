// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { beforeEach, expect, test, vi } from 'vitest';
import { studyI18n, studyI18nPlugin } from '../../../test/study-i18n';
import type { StudyScene } from '~/utils/study';
import KanjiCard from './KanjiCard.vue';

vi.stubGlobal('useI18n', () => studyI18n);
beforeEach(() => localStorage.clear());
const exercise = {
  character: '雨',
  skill: 'writing' as const,
  meanings: ['rain'],
  readings: ['あめ', 'ウ'],
  strokes: ['M1 2L5 6'],
  numbers: [],
  level: '10級',
  strokeCount: 8,
};
const scene = {
  segment: { textJa: { content: '雨の日は雨。', tokens: [{ s: '雨', r: 'あめ' }] }, urls: {} },
} as unknown as StudyScene;
const global = { plugins: [studyI18nPlugin], stubs: { UiBaseIcon: true, StudyCardPicture: true } };

test('the prompt hides every occurrence, keeps ink until comparison, and replays stroke order', async () => {
  const page = mount(KanjiCard, { props: { exercise, scene, revealed: false }, global });
  expect(page.text()).toContain('□の日は□。');
  expect(page.text()).not.toContain('雨');
  const pad = page.get('svg');
  vi.spyOn(pad.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 109, 109));
  await pad.trigger('pointerdown', { pointerId: 1, clientX: 10, clientY: 20, button: 0 });
  await pad.trigger('pointermove', { pointerId: 1, clientX: 90, clientY: 20 });
  await pad.trigger('pointerup', { pointerId: 1, clientX: 90, clientY: 20 });
  const drawn = pad.get('path[data-ink]').attributes('d') ?? '';
  expect(drawn.startsWith('M10,')).toBe(true);
  expect(drawn.endsWith(' Z')).toBe(true);
  await page.setProps({ revealed: true });
  expect(page.text()).toContain('雨の日は雨。');
  expect(page.findAll('svg').length).toBe(2);
  expect(page.get('[data-testid=kanji-replay]').attributes('type')).toBe('button');
  page.unmount();
});
test('ignores accidental micro-taps so a click bounce does not register as an extra stroke', async () => {
  const page = mount(KanjiCard, { props: { exercise, scene: null, revealed: false }, global });
  const pad = page.get('[data-testid=kanji-pad]');
  vi.spyOn(pad.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 109, 109));
  await pad.trigger('pointerdown', { pointerId: 1, clientX: 30, clientY: 60, button: 0 });
  await pad.trigger('pointerup', { pointerId: 1, clientX: 31, clientY: 61 });
  expect(pad.findAll('path[data-ink]')).toHaveLength(0);
  page.unmount();
});
test('paper and classic prompts work without a scene or an SVG', async () => {
  const page = mount(KanjiCard, {
    props: { exercise: { ...exercise, strokes: [] }, scene: null, revealed: false },
    global,
  });
  expect(page.find('[data-testid=kanji-settings-panel]').exists()).toBe(false);
  await page.get('[data-testid=kanji-settings-toggle]').trigger('click');
  await page.get('[data-testid=kanji-paper]').setValue(true);
  expect(page.text()).toContain('rain');
  expect(page.find('svg').exists()).toBe(false);
  await page.setProps({ revealed: true });
  expect(page.text()).toContain('雨 · 8画');
  page.unmount();
});
test('recognition hides readings, scene and meanings until reveal', async () => {
  const page = mount(KanjiCard, {
    props: { exercise: { ...exercise, skill: 'recognition' }, scene, revealed: false },
    global,
  });
  expect(page.text()).toContain('雨');
  expect(page.text()).not.toContain('rain');
  await page.setProps({ revealed: true });
  expect(page.text()).toContain('あめ ・ ウ');
  expect(page.text()).toContain('rain');
  page.unmount();
});

function example(word: string, spoken: string, form = word, lemma = word) {
  const scene = {
    segment: {
      textJa: {
        content: `${form}と${form}。`,
        tokens: [0, form.length + 1].map((b) => ({ b, e: b + form.length, s: form, d: lemma, r: spoken })),
      },
      urls: {},
    },
    wordTokens: [0, 1],
  } as unknown as StudyScene;
  const target = {
    ...exercise,
    character: word,
    readings: [word === '食べる' ? 'たべる' : 'おとな'],
    meanings: ['meaning'],
    parts: Array.from(word)
      .filter((c) => /\p{Unified_Ideograph}/u.test(c))
      .map((character) => ({ ...exercise, character })),
  };
  return mount(KanjiCard, { props: { exercise: target, scene, revealed: false }, global });
}
test('a whole irregular word is read in place, with one pad per character and no hint of its meaning', async () => {
  const page = example('大人', 'オトナ');
  expect(page.get('[data-testid=writing-sentence]').text()).toBe('おとなとおとな。');
  expect(page.text()).not.toContain('大人');
  expect(page.text()).not.toContain('meaning');
  const pads = page.findAll('[data-testid=kanji-pad]');
  expect(pads).toHaveLength(2);
  const second = pads[1]!;
  vi.spyOn(second.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 109, 109));
  await second.trigger('pointerdown', { pointerId: 1, clientX: 10, clientY: 20, button: 0 });
  await second.trigger('pointerup', { pointerId: 1 });
  expect(second.find('path[data-ink]').exists()).toBe(true);
  expect(pads[0]?.find('path[data-ink]').exists()).toBe(false);
  await page.setProps({ revealed: true });
  expect(page.text()).toContain('大人と大人。');
  expect(page.text()).toContain('meaning');
  expect(page.findAll('[data-testid=kanji-replay]')).toHaveLength(2);
  page.unmount();
});
test('conjugation includes okurigana, with the original word on the back', async () => {
  const page = example('食べる', 'タベタ', '食べた');
  expect(page.text()).toContain('たべたとたべた。');
  expect(page.findAll('[data-testid=kanji-pad]')).toHaveLength(3);
  await page.setProps({ revealed: true });
  expect(page.text()).toContain('食べたと食べた。');
  expect(page.text()).toContain('食べる');
  expect(page.findAll('[data-testid=kanji-replay]')).toHaveLength(1);
  page.unmount();
});
test('checks and replays kana cells too when their strokes are present on an inflected word', async () => {
  const part = (character: string, strokes: string[]) => ({ ...exercise, character, strokes });
  const inflectedScene = {
    segment: {
      textJa: {
        content: 'たくさん食べてね',
        tokens: [{ b: 4, e: 7, s: '食べて', d: '食べる', r: 'タベテ' }],
      },
      urls: {},
    },
    wordTokens: [0],
  } as unknown as StudyScene;
  const page = mount(KanjiCard, {
    props: {
      exercise: {
        ...exercise,
        character: '食べる',
        readings: ['たべる'],
        meanings: ['to eat'],
        parts: [part('食', ['M1 2L5 6']), part('べ', ['M1 2L5 6', 'M7 8L9 10']), part('て', ['M1 2L5 6'])],
      },
      scene: inflectedScene,
      revealed: false,
    },
    global,
  });
  const pads = page.findAll('[data-testid=kanji-pad]');
  expect(pads).toHaveLength(3);
  vi.spyOn(pads[0]!.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 109, 109));
  await pads[0]!.trigger('pointerdown', { pointerId: 1, clientX: 10, clientY: 20, button: 0 });
  await pads[0]!.trigger('pointerup', { pointerId: 1, clientX: 80, clientY: 20 });
  await page.get('[data-testid=kanji-check]').trigger('click');
  expect(page.findAll('[data-testid=kanji-feedback]').map((el) => el.text())).toEqual([
    'Manual',
    'Strokes 0 of 2',
    'Strokes 0 of 1',
  ]);
  await page.setProps({ revealed: true });
  expect(page.findAll('[data-testid=kanji-replay]')).toHaveLength(3);
  page.unmount();
});
test('clears ink when moving to another card with the same kanji and a different reading', async () => {
  const gold = (reading: string) => ({
    ...exercise,
    character: '金',
    readings: [reading],
    parts: [{ ...exercise, character: '金' }],
  });
  const page = mount(KanjiCard, { props: { exercise: gold('きん'), scene: null, revealed: false }, global });
  const pad = page.get('[data-testid=kanji-pad]');
  vi.spyOn(pad.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 109, 109));
  await pad.trigger('pointerdown', { pointerId: 1, clientX: 10, clientY: 20, button: 0 });
  await pad.trigger('pointerup', { pointerId: 1, clientX: 80, clientY: 20 });
  expect(pad.findAll('path[data-ink]')).toHaveLength(1);
  await page.setProps({ exercise: gold('かね') });
  expect(pad.findAll('path[data-ink]')).toHaveLength(0);
  page.unmount();
});
test('a scene with another reading falls back to the cue and meaning without revealing the word', () => {
  const page = example('大人', 'タイジン');
  expect(page.text()).toContain('おとな');
  expect(page.text()).toContain('meaning');
  expect(page.text()).not.toContain('大人');
  expect(page.find('[data-testid=writing-sentence]').exists()).toBe(false);
  page.unmount();
});

test('checks each cell before revealing, retries one without clearing the other and rechecks on reveal', async () => {
  const page = example('大人', 'オトナ');
  const pads = page.findAll('[data-testid=kanji-pad]');
  const results = () => page.findAll('[data-testid=kanji-feedback]').map((item) => item.text());
  const check = page.get('[data-testid=kanji-check]');
  expect(check.attributes('disabled')).toBeDefined();
  for (const pad of pads) {
    vi.spyOn(pad.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 109, 109));
    for (const y of [20, 60]) {
      await pad.trigger('pointerdown', { pointerId: 1, clientX: 10, clientY: y, button: 0 });
      await pad.trigger('pointerup', { pointerId: 1, clientX: 80, clientY: y });
    }
  }
  await check.trigger('click');
  expect(results()).toEqual(['Strokes 2 of 1 Try again', 'Strokes 2 of 1 Try again']);
  expect(page.text()).not.toContain('大人');
  await page.get('[data-testid=kanji-feedback] button').trigger('click');
  expect(results()).toEqual([]);
  expect(pads.map((pad) => pad.findAll('path[data-ink]').length)).toEqual([0, 2]);
  await page.setProps({ revealed: true });
  expect(results()).toEqual(['Strokes 0 of 1', 'Strokes 2 of 1']);
  expect(page.text()).toContain('大人');
  page.unmount();
});

test('remembers the checking level without storing ink and leaves paper and recognition ungraded', async () => {
  const render = () => mount(KanjiCard, { props: { exercise, scene: null, revealed: false }, global });
  let page = render();
  const level = '[data-testid=kanji-check-level]';
  expect(page.find('[data-testid=kanji-settings-panel]').exists()).toBe(false);
  await page.get('[data-testid=kanji-settings-toggle]').trigger('click');
  expect(page.get<HTMLSelectElement>(level).element.value).toBe('standard');
  await page.get(level).setValue('strict');
  page.unmount();
  page = render();
  await page.get('[data-testid=kanji-settings-toggle]').trigger('click');
  expect(page.get<HTMLSelectElement>(level).element.value).toBe('strict');
  await page.get(level).setValue('manual');
  expect(page.find('[data-testid=kanji-check]').exists()).toBe(false);
  expect(page.find('[data-testid=kanji-pad]').exists()).toBe(true);
  await page.get('[data-testid=kanji-paper]').setValue(true);
  expect(page.find(level).exists()).toBe(false);
  await page.get('[data-testid=kanji-paper]').setValue(false);
  await page.setProps({ exercise: { ...exercise, skill: 'recognition' } });
  expect(page.find(level).exists()).toBe(false);
  expect(page.find('[data-testid=kanji-settings-toggle]').exists()).toBe(false);
  page.unmount();
});

test('toggles stroke-order checking independently of the strictness level', async () => {
  const page = mount(KanjiCard, { props: { exercise, scene: null, revealed: false }, global });
  await page.get('[data-testid=kanji-settings-toggle]').trigger('click');
  const level = page.get<HTMLSelectElement>('[data-testid=kanji-check-level]');
  const order = () => page.get<HTMLInputElement>('[data-testid=kanji-check-order]');
  expect(level.element.value).toBe('standard');
  expect(order().element.checked).toBe(true);
  await level.setValue('relaxed');
  expect(order().element.checked).toBe(false);
  await order().setValue(true);
  expect(order().element.checked).toBe(true);
  await level.setValue('strict');
  expect(order().element.checked).toBe(true);
  await order().setValue(false);
  expect(order().element.checked).toBe(false);
  await level.setValue('manual');
  expect(page.find('[data-testid=kanji-check-order]').exists()).toBe(false);
  page.unmount();
});

test('previews a new writing card with animated strokes first, then clears into an empty pad on demand', async () => {
  const page = mount(KanjiCard, { props: { exercise, scene, revealed: false, fresh: true }, global });
  expect(page.find('[data-testid=kanji-primer-badge]').exists()).toBe(true);
  expect(page.find('[data-testid=kanji-replay]').exists()).toBe(true);
  expect(page.find('[data-testid=kanji-pad]').exists()).toBe(false);
  expect(page.text()).toContain('雨の日は雨。');
  await page.get('[data-testid=kanji-primer-start]').trigger('click');
  expect(page.find('[data-testid=kanji-primer-badge]').exists()).toBe(false);
  expect(page.find('[data-testid=kanji-pad]').exists()).toBe(true);
  expect(page.find('[data-testid=kanji-replay]').exists()).toBe(false);
  expect(page.text()).toContain('□の日は□。');
  // Turning off the primer preference persists and skips the preview on subsequent new cards.
  await page.get('[data-testid=kanji-settings-toggle]').trigger('click');
  await page.get('[data-testid=kanji-primer-toggle]').setValue(false);
  page.unmount();
  const second = mount(KanjiCard, { props: { exercise, scene, revealed: false, fresh: true }, global });
  expect(second.find('[data-testid=kanji-primer-badge]').exists()).toBe(false);
  expect(second.find('[data-testid=kanji-pad]').exists()).toBe(true);
  second.unmount();
});

test('highlights mistaken or missing strokes on the revealed solution diagram', async () => {
  const pathProto = Object.getPrototypeOf(
    document.createElementNS('http://www.w3.org/2000/svg', 'path'),
  ) as SVGPathElement;
  const original = pathProto.getTotalLength;
  const originalPoint = pathProto.getPointAtLength;
  // Minimal linear SVG path geometry so compareWriting runs in happy-dom and produces referenceMistakes.
  const endpoints = (d: string) => {
    const nums = [...d.matchAll(/[-+]?\d+(?:\.\d+)?/g)].map(Number);
    return { x1: nums[0] ?? 0, y1: nums[1] ?? 0, x2: nums[nums.length - 2] ?? 0, y2: nums[nums.length - 1] ?? 0 };
  };
  pathProto.getTotalLength = function () {
    const { x1, y1, x2, y2 } = endpoints(this.getAttribute('d') ?? '');
    return Math.hypot(x2 - x1, y2 - y1);
  };
  pathProto.getPointAtLength = function (dist: number) {
    const { x1, y1, x2, y2 } = endpoints(this.getAttribute('d') ?? '');
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    const t = dist / len;
    return { x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t } as DOMPoint;
  };
  try {
    const twoStroke = {
      ...exercise,
      character: '十',
      strokeCount: 2,
      strokes: ['M10,55 L100,55', 'M55,10 L55,100'],
      numbers: [
        [10, 50],
        [55, 10],
      ] as [number, number][],
    };
    const page = mount(KanjiCard, { props: { exercise: twoStroke, scene: null, revealed: false }, global });
    const pad = page.get('[data-testid=kanji-pad]');
    vi.spyOn(pad.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 109, 109));
    // Draw only stroke 1 (horizontal), omitting stroke 2 (vertical).
    await pad.trigger('pointerdown', { pointerId: 1, clientX: 10, clientY: 55, button: 0 });
    await pad.trigger('pointerup', { pointerId: 1, clientX: 100, clientY: 55 });
    await page.setProps({ revealed: true });
    expect(page.get('[data-testid=kanji-feedback]').attributes('data-result')).toBe('missing');
    const solutionMistakes = page
      .findAll('.kanji-strokes__ink path')
      .flatMap((el, i) => (el.classes('is-mistake') ? [i + 1] : []));
    const numberMistakes = page
      .findAll('.kanji-strokes__numbers text')
      .flatMap((el, i) => (el.classes('is-mistake') ? [i + 1] : []));
    expect(solutionMistakes).toEqual([2]);
    expect(numberMistakes).toEqual([2]);
    page.unmount();
  } finally {
    pathProto.getTotalLength = original;
    pathProto.getPointAtLength = originalPoint;
  }
});

test('shows components on primer/back, disambiguates homophones, detects wrong homophone, and supports hint + accept override', async () => {
  const pathProto = Object.getPrototypeOf(
    document.createElementNS('http://www.w3.org/2000/svg', 'path'),
  ) as SVGPathElement;
  const original = pathProto.getTotalLength;
  const originalPoint = pathProto.getPointAtLength;
  const endpoints = (d: string) => {
    const nums = [...d.matchAll(/[-+]?\d+(?:\.\d+)?/g)].map(Number);
    return { x1: nums[0] ?? 0, y1: nums[1] ?? 0, x2: nums[nums.length - 2] ?? 0, y2: nums[nums.length - 1] ?? 0 };
  };
  pathProto.getTotalLength = function () {
    const { x1, y1, x2, y2 } = endpoints(this.getAttribute('d') ?? '');
    return Math.hypot(x2 - x1, y2 - y1);
  };
  pathProto.getPointAtLength = function (dist: number) {
    const { x1, y1, x2, y2 } = endpoints(this.getAttribute('d') ?? '');
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    const t = dist / len;
    return { x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t } as DOMPoint;
  };
  try {
    const treeScene = {
      segment: {
        textJa: { content: 'この木の棒', tokens: [{ b: 2, e: 3, s: '木', d: '木', r: 'キ' }] },
        urls: {},
      },
      wordTokens: [0],
    } as unknown as StudyScene;
    const treeExercise = {
      ...exercise,
      character: '木',
      readings: ['き'],
      meanings: ['tree'],
      parts: [
        {
          ...exercise,
          character: '木',
          strokes: ['M10,55 L100,55', 'M55,10 L55,100'],
          components: [{ character: '十', meaning: 'ten' }],
        },
      ],
      homophones: [
        {
          headword: '気',
          gloss: 'spirit',
          diffIndex: 0,
          diffCharacter: '気',
          strokes: ['M10,20 L100,20'],
        },
      ],
    };
    const page = mount(KanjiCard, {
      props: { exercise: treeExercise, scene: treeScene, revealed: false, fresh: true },
      global,
    });
    // Primer shows components breakdown before starting.
    expect(page.get('[data-testid=kanji-components]').text()).toContain('十');
    await page.get('[data-testid=kanji-primer-start]').trigger('click');

    // Front shows disambiguation meaning pill because homophones exist.
    expect(page.get('[data-testid=kanji-disambiguation]').text()).toBe('tree');

    // Request next-stroke ghost hint, then draw the wrong homophone (気 = 1 horizontal stroke).
    await page.get('[data-testid=kanji-hint]').trigger('click');
    expect(page.get('[data-testid=kanji-hint-stroke]').attributes('d')).toBe('M10,55 L100,55');

    const pad = page.get('[data-testid=kanji-pad]');
    vi.spyOn(pad.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 109, 109));
    await pad.trigger('pointerdown', { pointerId: 1, clientX: 10, clientY: 20, button: 0 });
    await pad.trigger('pointerup', { pointerId: 1, clientX: 100, clientY: 20 });
    // Hint clears once learner starts drawing on that cell.
    expect(page.find('[data-testid=kanji-hint-stroke]').exists()).toBe(false);

    await page.get('[data-testid=kanji-check]').trigger('click');
    expect(page.get('[data-testid=kanji-wrong-homophone]').text()).toBe('You wrote 気 (spirit)');

    // 1-tap override accepts the stroke and surfaces the quick reveal CTA.
    await page.get('[data-testid=kanji-accept]').trigger('click');
    expect(page.get('[data-testid=kanji-feedback]').attributes('data-result')).toBe('correct');
    await page.get('[data-testid=kanji-reveal-passed]').trigger('click');
    expect(page.emitted('reveal')).toHaveLength(1);

    await page.setProps({ revealed: true });
    expect(page.get('[data-testid=kanji-homophones]').text()).toContain('気');
    expect(page.get('[data-testid=kanji-components]').text()).toContain('十');
    page.unmount();
  } finally {
    pathProto.getTotalLength = original;
    pathProto.getPointAtLength = originalPoint;
  }
});

test('steps through strokes one by one on practice-sheet grids and exits stepping on replay', async () => {
  const twoStroke = {
    ...exercise,
    character: '十',
    strokeCount: 2,
    strokes: ['M10,55 L100,55', 'M55,10 L55,100'],
    numbers: [
      [10, 50],
      [55, 10],
    ] as [number, number][],
  };
  const page = mount(KanjiCard, { props: { exercise: twoStroke, scene: null, revealed: true }, global });
  expect(page.find('[data-testid=kanji-stroke-step]').exists()).toBe(false);

  await page.get('[data-testid=kanji-stroke-next]').trigger('click');
  expect(page.get('[data-testid=kanji-stroke-step]').text()).toBe('1/2');
  expect(page.findAll('.kanji-strokes__ink path').map((el) => el.classes())).toEqual([['is-current'], ['is-hidden']]);

  await page.get('[data-testid=kanji-stroke-next]').trigger('click');
  expect(page.get('[data-testid=kanji-stroke-step]').text()).toBe('2/2');
  expect(page.findAll('.kanji-strokes__ink path').map((el) => el.classes())).toEqual([['is-done'], ['is-current']]);
  expect(page.get('[data-testid=kanji-stroke-next]').attributes('disabled')).toBeDefined();

  await page.get('[data-testid=kanji-stroke-prev]').trigger('click');
  expect(page.get('[data-testid=kanji-stroke-step]').text()).toBe('1/2');
  expect(page.get('[data-testid=kanji-stroke-prev]').attributes('disabled')).toBeDefined();

  await page.get('[data-testid=kanji-replay]').trigger('click');
  expect(page.find('[data-testid=kanji-stroke-step]').exists()).toBe(false);
  expect(page.findAll('.kanji-strokes__ink path').map((el) => el.classes())).toEqual([[], []]);
  page.unmount();
});

test('shows visually similar kanji on primer/back and flags when the learner draws a lookalike', async () => {
  const pathProto = Object.getPrototypeOf(
    document.createElementNS('http://www.w3.org/2000/svg', 'path'),
  ) as SVGPathElement;
  const original = pathProto.getTotalLength;
  const originalPoint = pathProto.getPointAtLength;
  const endpoints = (d: string) => {
    const nums = [...d.matchAll(/[-+]?\d+(?:\.\d+)?/g)].map(Number);
    return { x1: nums[0] ?? 0, y1: nums[1] ?? 0, x2: nums[nums.length - 2] ?? 0, y2: nums[nums.length - 1] ?? 0 };
  };
  pathProto.getTotalLength = function () {
    const { x1, y1, x2, y2 } = endpoints(this.getAttribute('d') ?? '');
    return Math.hypot(x2 - x1, y2 - y1);
  };
  pathProto.getPointAtLength = function (dist: number) {
    const { x1, y1, x2, y2 } = endpoints(this.getAttribute('d') ?? '');
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    const t = dist / len;
    return { x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t } as DOMPoint;
  };
  try {
    const bookExercise = {
      ...exercise,
      character: '本',
      readings: ['ほん'],
      meanings: ['book'],
      strokes: ['M10,55 L100,55', 'M55,10 L55,100'],
      similar: [
        { character: '末', meaning: 'end', strokes: ['M10,20 L100,20'] },
        { character: '本', meaning: 'book', strokes: ['M10,55 L100,55'] },
      ],
    };
    const page = mount(KanjiCard, {
      props: { exercise: bookExercise, scene: null, revealed: false, fresh: true },
      global,
    });
    // Primer displays lookalikes while filtering out the kanji itself.
    expect(page.get('[data-testid=kanji-similar]').text()).toContain('末');
    expect(page.get('[data-testid=kanji-similar]').text()).toContain('end');
    expect(page.get('[data-testid=kanji-similar]').text()).not.toContain('book');

    await page.get('[data-testid=kanji-primer-start]').trigger('click');
    const pad = page.get('[data-testid=kanji-pad]');
    vi.spyOn(pad.element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 109, 109));
    // Draw the lookalike 末 (single high horizontal stroke).
    await pad.trigger('pointerdown', { pointerId: 1, clientX: 10, clientY: 20, button: 0 });
    await pad.trigger('pointerup', { pointerId: 1, clientX: 100, clientY: 20 });
    await page.get('[data-testid=kanji-check]').trigger('click');
    expect(page.get('[data-testid=kanji-wrong-similar]').text()).toBe('You wrote 末 (end)');

    await page.setProps({ revealed: true });
    expect(page.get('[data-testid=kanji-similar]').text()).toContain('末');
    page.unmount();
  } finally {
    pathProto.getTotalLength = original;
    pathProto.getPointAtLength = originalPoint;
  }
});
