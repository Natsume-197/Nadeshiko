import type { CardMemory } from '~/utils/studyCards';

/** How likely the card was to be remembered at a moment, between the points that the curve has. */
export function recallAt(curve: CardMemory['curve'], at: number): number {
  const next = curve.findIndex(([moment]) => moment > at);
  if (next === 0) return curve[0]?.[1] ?? 0;
  if (next < 0) return curve.at(-1)?.[1] ?? 0;
  const [[from, before], [to, after]] = [curve[next - 1], curve[next]] as [[number, number], [number, number]];
  return before + ((after - before) * (at - from)) / (to - from);
}

/** What its chart is made of: from left to right, 0 to 1, and from the lowest that it shows to 100 %, 0 to 1. The paths go
 * in a box of 1000 by 100. */
export function recallPaths({ curve, goal, now }: CardMemory) {
  const from = curve[0]?.[0] ?? 0;
  const to = Math.max(curve.at(-1)?.[0] ?? 0, from + 1);
  const lowest = Math.min(goal, ...curve.map(([, recall]) => recall));
  const floor = Math.max(0, lowest - (1 - lowest) * 0.2);
  const up = (recall: number) => (recall - floor) / (1 - floor);
  const across = (at: number) => (at - from) / (to - from);

  const line = (points: CardMemory['curve']) =>
    points
      .map(
        ([at, recall], i) => `${i ? 'L' : 'M'}${(across(at) * 1000).toFixed(1)} ${((1 - up(recall)) * 100).toFixed(2)}`,
      )
      .join('');
  const today = recallAt(curve, now);
  const past = curve.filter(([at]) => at <= now);
  const ahead = curve.filter(([at]) => at > now);

  // Far below what they want, one more line says how far.
  const low = Math.ceil(lowest * 10) / 10;
  const lines = [1, goal, ...(low < goal - 0.12 ? [low] : [])];
  return {
    from,
    to,
    up,
    now: across(now),
    nowUp: up(today),
    past: line([...past, [now, today]]),
    ahead: line([[now, today], ...ahead]),
    lines: lines.map((recall) => ({ recall, up: up(recall), goal: recall === goal })),
  };
}
