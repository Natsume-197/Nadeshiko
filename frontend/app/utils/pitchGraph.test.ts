import { describe, expect, test } from 'vitest';
import { pitchDrawing, pitchKind } from './pitchGraph';

test.each([
  [3, 0, 'heiban'],
  [3, 1, 'atamadaka'],
  [3, 2, 'nakadaka'],
  [3, 3, 'odaka'],
] as const)('a word of %i morae that falls after %i is %s', (morae, downstep, kind) => {
  expect(pitchKind(morae, downstep)).toBe(kind);
});

describe('pitchDrawing', () => {
  test('食べる rises to べ and falls on る, with the particle low', () => {
    const drawing = pitchDrawing(
      [
        { text: 'タ', high: false, drop: false },
        { text: 'ベ', high: true, drop: true },
        { text: 'ル', high: false, drop: false },
      ],
      2,
    );
    expect(drawing).toEqual({
      kind: 'nakadaka',
      points: [
        { x: 21, y: 44, text: 'タ', particle: false },
        { x: 47, y: 26, text: 'ベ', particle: false },
        { x: 73, y: 44, text: 'ル', particle: false },
        { x: 99, y: 44, text: '', particle: true },
      ],
      width: 107,
      height: 50,
      path: 'M21 44 L47 26 L73 44 L99 44',
      label: 'タベル [2]',
    });
  });

  test('a flat word keeps its particle high, and a mora of two kana takes more room', () => {
    const { points, kind } = pitchDrawing(
      [
        { text: 'シャ', high: false, drop: false },
        { text: 'イ', high: true, drop: false },
      ],
      0,
    );
    expect(kind).toBe('heiban');
    expect(points.map(({ x, y }) => [x, y])).toEqual([
      [27, 44],
      [59, 26],
      [85, 26],
    ]);
  });
});
