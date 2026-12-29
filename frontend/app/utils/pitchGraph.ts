import type { PitchMora } from '~/utils/wordCard';

/** The drawing of one pitch accent: a dot per mora, high or low, joined by lines, with its kana above. */
export type PitchKind = 'heiban' | 'atamadaka' | 'nakadaka' | 'odaka';

export interface PitchPoint {
  x: number;
  y: number;
  text: string;
  /** The particle after the word, drawn hollow. */
  particle: boolean;
}

export interface PitchDrawing {
  kind: PitchKind;
  points: PitchPoint[];
  width: number;
  height: number;
  path: string;
  label: string;
}

export const PITCH_TEXT_Y = 11;
export const PITCH_DOT_RADIUS = 4.5;

const HIGH_Y = 26;
const LOW_Y = 44;
const PAD = 8;
const HEIGHT = 50;

/** Width of a mora's column: a mora of two kana (しゃ) needs more room than one. */
const columnWidth = (text: string) => Math.max(26, [...text].length * 15 + 8);

export function pitchKind(morae: number, downstep: number): PitchKind {
  if (downstep === 0) return 'heiban';
  if (downstep === 1) return 'atamadaka';
  return downstep >= morae ? 'odaka' : 'nakadaka';
}

export function pitchDrawing(morae: readonly PitchMora[], downstep: number): PitchDrawing {
  const kind = pitchKind(morae.length, downstep);
  const points: PitchPoint[] = [];
  let x = PAD;
  for (const mora of morae) {
    const width = columnWidth(mora.text);
    points.push({ x: x + width / 2, y: mora.high ? HIGH_Y : LOW_Y, text: mora.text, particle: false });
    x += width;
  }
  // Only a flat word keeps its particle high.
  points.push({ x: x + 13, y: kind === 'heiban' ? HIGH_Y : LOW_Y, text: '', particle: true });
  return {
    kind,
    points,
    width: x + 13 + PAD,
    height: HEIGHT,
    path: points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' '),
    label: `${morae.map((mora) => mora.text).join('')} [${downstep}]`,
  };
}
