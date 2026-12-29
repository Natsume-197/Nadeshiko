import { describe, expect, test } from 'vitest';
import { checkWriting, compareWriting } from './kanjiWriting';

const stroke = (x: number, y: number, endX: number, endY: number) =>
  Array.from({ length: 17 }, (_, i) => ({ x: x + ((endX - x) * i) / 16, y: y + ((endY - y) * i) / 16 }));
const poly = (...pts: Array<[number, number]>) => {
  const arc = [0];
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const cur = pts[i];
    arc.push((arc[i - 1] ?? 0) + (prev && cur ? Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) : 0));
  }
  const total = arc.at(-1) ?? 1;
  return Array.from({ length: 17 }, (_, s) => {
    const target = (s * total) / 16;
    let idx = 1;
    while (idx < arc.length - 1 && (arc[idx] ?? 0) < target) idx++;
    const a = arc[idx - 1] ?? 0;
    const b = arc[idx] ?? a;
    const k = b > a ? (target - a) / (b - a) : 0;
    const p0 = pts[idx - 1] ?? [0, 0];
    const p1 = pts[idx] ?? p0;
    return { x: p0[0] + (p1[0] - p0[0]) * k, y: p0[1] + (p1[1] - p0[1]) * k };
  });
};

const across = stroke(10, 55, 100, 55);
const down = stroke(55, 10, 55, 100);
const ten = [across, down];

describe('checking a handwritten kanji', () => {
  test('tolerates scale and position changes without accepting a tap or a scribble', () => {
    const smaller = ten.map((line) => line.map(({ x, y }) => ({ x: x * 0.6 + 15, y: y * 0.6 + 8 })));
    expect(compareWriting(smaller, ten, 'strict')).toEqual({ kind: 'correct' });
    expect(compareWriting([[], down], ten, 'relaxed')).toMatchObject({ kind: 'shape', stroke: 1, mistakes: [1] });
    expect(compareWriting([stroke(0, 0, 2, 0)], [across], 'relaxed').kind).toBe('different');
    const zigzag = across.map(({ x, y }, i) => ({ x, y: y + (i % 2) * 25 }));
    expect(compareWriting([zigzag, down], ten, 'relaxed')).toMatchObject({ kind: 'shape', stroke: 1, mistakes: [1] });
  });

  test('pinpoints a single missing or extra stroke, reports count for larger gaps, and rejects duplicates', () => {
    expect(compareWriting([across], ten, 'relaxed')).toMatchObject({
      kind: 'missing',
      stroke: 2,
      mistakes: [],
      referenceMistakes: [2],
    });
    expect(compareWriting([...ten, down], ten, 'strict')).toMatchObject({
      kind: 'extra',
      stroke: 3,
      mistakes: [3],
      referenceMistakes: [],
    });
    expect(compareWriting([across], [...ten, across, down], 'standard')).toMatchObject({
      kind: 'count',
      actual: 1,
      expected: 4,
      referenceMistakes: [2, 3, 4],
    });
    expect(compareWriting([down, down], ten, 'relaxed').kind).toBe('shape');
  });

  test('checks order and direction according to level and the independent checkOrder toggle', () => {
    const swapped = [down, across];
    const backwards = [across, [...down].reverse()];
    for (const level of ['standard', 'strict'] as const) {
      expect(compareWriting(swapped, ten, level)).toMatchObject({ kind: 'order', stroke: 1, mistakes: [1, 2] });
      expect(compareWriting(backwards, ten, level)).toMatchObject({ kind: 'direction', stroke: 2, mistakes: [2] });
    }
    expect(compareWriting(swapped, ten, 'relaxed').kind).toBe('correct');
    expect(compareWriting(backwards, ten, 'relaxed').kind).toBe('correct');
    // Independent checkOrder overrides the preset default in both directions.
    expect(compareWriting(swapped, ten, 'relaxed', { checkOrder: true })).toMatchObject({ kind: 'order', stroke: 1 });
    expect(compareWriting(swapped, ten, 'standard', { checkOrder: false }).kind).toBe('correct');
    expect(compareWriting(backwards, ten, 'strict', { checkOrder: false }).kind).toBe('correct');
  });

  test('checks proportions more closely in strict mode and highlights multiple errors at once', () => {
    const high = [stroke(10, 44, 100, 44), down];
    expect(compareWriting(high, ten, 'standard').kind).toBe('correct');
    expect(compareWriting(high, ten, 'strict')).toMatchObject({ kind: 'shape', stroke: 1, mistakes: [1] });

    const bothBackwards = [[...across].reverse(), [...down].reverse()];
    const multi = compareWriting(bothBackwards, ten, 'standard');
    expect(multi).toMatchObject({ kind: 'direction', stroke: 1, mistakes: [1, 2] });
    expect(multi.issues).toEqual([
      { kind: 'direction', stroke: 1 },
      { kind: 'direction', stroke: 2 },
    ]);
  });

  test('diagnoses relative bar proportions, crossings, length, hooks, and different characters', () => {
    // 未 vs 末 (top bar shorter than second bar -> inverted looks like 末).
    const mi = [
      stroke(30, 32, 78, 32),
      stroke(16, 56, 92, 56),
      stroke(54, 12, 54, 96),
      stroke(54, 56, 18, 86),
      stroke(54, 56, 90, 86),
    ];
    const matsu = [
      stroke(16, 32, 92, 32),
      stroke(30, 56, 78, 56),
      stroke(54, 12, 54, 96),
      stroke(54, 56, 18, 86),
      stroke(54, 56, 90, 86),
    ];
    expect(compareWriting(matsu, mi, 'standard', { character: '未' })).toMatchObject({
      kind: 'shorter',
      stroke: 1,
      other: 2,
      looksLike: '末',
      mistakes: [1],
    });

    // 牛 vs 午 (vertical stem crosses top bar in 牛, stops at top bar in 午).
    const ushi = [stroke(32, 20, 20, 48), stroke(28, 38, 80, 38), stroke(14, 66, 92, 66), stroke(54, 12, 54, 94)];
    const uma = [stroke(32, 20, 20, 48), stroke(28, 38, 80, 38), stroke(14, 66, 92, 66), stroke(54, 38, 54, 94)];
    expect(compareWriting(uma, ushi, 'standard', { character: '牛' })).toMatchObject({
      kind: 'crossing',
      stroke: 2,
      other: 4,
      looksLike: '午',
      mistakes: [2, 4],
    });
    expect(compareWriting(ushi, uma, 'standard', { character: '午' })).toMatchObject({
      kind: 'noCrossing',
      stroke: 2,
      other: 4,
      looksLike: '牛',
      mistakes: [2, 4],
    });

    // Length error: right position & direction, stops far too short.
    const shortBar = [stroke(38, 55, 62, 55), down];
    expect(compareWriting(shortBar, ten, 'standard')).toMatchObject({ kind: 'length', stroke: 1, mistakes: [1] });

    // Calligraphic hook (hane): forgiven in standard, diagnosed as `hook` in strict.
    const hookedRef = [poly([54, 14], [54, 88], [40, 76]), stroke(18, 42, 42, 42)];
    const straightStem = [stroke(54, 14, 54, 88), stroke(18, 42, 42, 42)];
    expect(compareWriting(straightStem, hookedRef, 'standard')).toEqual({ kind: 'correct' });
    expect(compareWriting(straightStem, hookedRef, 'strict')).toMatchObject({ kind: 'hook', stroke: 1, mistakes: [1] });

    // Completely unrelated character with the same stroke count.
    const unrelated = [stroke(15, 20, 45, 20), stroke(15, 85, 85, 85)];
    expect(compareWriting(unrelated, ten, 'standard')).toMatchObject({ kind: 'different', mistakes: [1, 2] });
  });

  test('checks curved kana strokes and dakuten order and direction across levels', () => {
    const curve = Array.from({ length: 17 }, (_, i) => {
      const t = i / 16;
      return t < 0.45
        ? { x: 20 + (t / 0.45) * 60, y: 24 }
        : { x: 80 - Math.sin(((t - 0.45) / 0.55) * Math.PI) * 35, y: 24 + ((t - 0.45) / 0.55) * 64 };
    });
    const dot1 = stroke(67, 27, 74, 35);
    const dot2 = stroke(73, 22, 82, 29);
    const be = [curve, dot1, dot2];
    expect(compareWriting(be, be, 'strict')).toEqual({ kind: 'correct' });
    expect(compareWriting([[...curve].reverse()], [curve], 'standard')).toMatchObject({
      kind: 'direction',
      stroke: 1,
      mistakes: [1],
    });
    expect(compareWriting([[...curve].reverse()], [curve], 'relaxed')).toEqual({ kind: 'correct' });
    expect(compareWriting([curve, dot2, dot1], be, 'standard')).toMatchObject({
      kind: 'order',
      stroke: 2,
      mistakes: [2, 3],
    });
    expect(compareWriting([curve, dot2, dot1], be, 'relaxed')).toEqual({ kind: 'correct' });
    expect(compareWriting([curve, [...dot1].reverse(), dot2], be, 'standard')).toMatchObject({
      kind: 'direction',
      stroke: 2,
      mistakes: [2],
    });
    expect(compareWriting([curve, [...dot1].reverse(), dot2], be, 'relaxed')).toEqual({ kind: 'correct' });
  });

  test('forgives optional calligraphic hooks, natural aspect ratio differences, and corner timing in standard mode', () => {
    // Reference with calligraphic bounce-up hook on left vertical (like け) vs clean straight handwritten vertical.
    const refKe = [poly([26, 20], [25, 76], [35, 65]), stroke(48, 42, 84, 42), poly([68, 18], [68, 60], [54, 88])];
    const handKe = [stroke(26, 20, 26, 80), stroke(48, 42, 84, 42), poly([68, 18], [68, 60], [54, 88])];
    expect(compareWriting(handKe, refKe, 'standard')).toEqual({ kind: 'correct' });

    // Narrow reference frame (like 月) drawn ~20% wider and without its bottom hook.
    const refBox = [
      poly([35, 16], [34, 66], [24, 94]),
      poly([36, 18], [75, 16], [75, 92], [67, 86]),
      stroke(36, 40, 74, 38),
      stroke(36, 58, 74, 56),
    ];
    const widerHand = [
      poly([30, 20], [29, 60], [25, 88]),
      poly([30, 20], [74, 20], [74, 88]),
      stroke(30, 44, 74, 44),
      stroke(30, 64, 74, 64),
    ];
    expect(compareWriting(widerHand, refBox, 'standard')).toEqual({ kind: 'correct' });
  });

  test('keeps manual grading for missing references or unsupported SVG geometry when stroke counts match', () => {
    expect(checkWriting(['M0,0 L20,0'], [], 'standard')).toEqual({ kind: 'manual' });
    expect(checkWriting([], ['M0,0 L20,0'], 'manual')).toEqual({ kind: 'manual' });
    expect(checkWriting(['M0,0 L20,0'], ['M0,0 L20,0'], 'strict')).toEqual({ kind: 'manual' });
    expect(checkWriting(['M0,0 L20,0', 'M0,10 L20,10'], ['M0,0 L20,0'], 'standard')).toMatchObject({
      kind: 'count',
      actual: 2,
      expected: 1,
    });
  });
});
