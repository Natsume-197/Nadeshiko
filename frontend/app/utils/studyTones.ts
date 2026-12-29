/** The colours of the charts of the study pages, where they say how much: the steps are in the styles, for each theme. */
export type Ramp = 'blue' | 'green' | 'red' | 'ease';

const STEPS = 5;

/** The colour at this share of a ramp, from 0 to 1. */
export function toneOf(ramp: Ramp, share: number): string {
  const at = Math.min(1, Math.max(0, share)) * (STEPS - 1);
  const step = Math.min(STEPS - 1, Math.floor(at) + 1);
  const next = Math.round((at - step + 1) * 100);
  return `color-mix(in srgb, var(--study-${ramp}-${step + 1}) ${next}%, var(--study-${ramp}-${step}))`;
}

/** From one share of a ramp to another, for the `n`th of `count`. */
export const toneAlong = (ramp: Ramp, [from, to]: readonly [number, number], n: number, count: number): string =>
  toneOf(ramp, from + (to - from) * (count > 1 ? n / (count - 1) : 0));
