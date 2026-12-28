/**
 * Smooth Japanese brush-pen ink for the kanji writing pad (109×109 view box).
 * Filters pointer jitter with arc-length-invariant streamline + macro corner
 * detection + centripetal Catmull-Rom spline interpolation so both slow
 * pixel-quantized mouse curves and fast sparse sweeps flow organically instead
 * of collapsing into straight chords, while keeping crisp 90° corners and hooks.
 */

export interface InkSample {
  x: number;
  y: number;
  /** Timestamp in ms (used for velocity-based brush thinning on mouse/touch). */
  t: number;
  /** Stylus pressure in (0, 1] when available, or 0 for mouse/touch. */
  p: number;
}

interface Vec2 {
  x: number;
  y: number;
}

interface Knot extends InkSample {
  /** True when the stroke makes a genuine macro turn here (e.g. 90° corner or hook). */
  corner: boolean;
  /** Smoothed pointer speed in viewBox units/ms, measured before spline resampling. */
  speed: number;
}

interface SpinePoint extends Vec2 {
  speed: number;
  p: number;
  corner: boolean;
}

const fmt = (n: number) => Number(n.toFixed(2));
const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
const dotPath = (c: Vec2, r = 2.35) =>
  `M${fmt(c.x - r)},${fmt(c.y)} a${r},${r} 0 1,0 ${r * 2},0 a${r},${r} 0 1,0 ${-r * 2},0 Z`;

function turnDot(prev: Vec2, cur: Vec2, next: Vec2): number {
  const ax = cur.x - prev.x;
  const ay = cur.y - prev.y;
  const bx = next.x - cur.x;
  const by = next.y - cur.y;
  const al = Math.hypot(ax, ay);
  const bl = Math.hypot(bx, by);
  if (al < 1e-4 || bl < 1e-4) return 1;
  return (ax * bx + ay * by) / (al * bl);
}

/**
 * Measure the turning cosine across a macro distance window (`minSpan` viewBox
 * units on each side) so 1–2px mouse stair-stepping on curves never masquerades
 * as a sharp 90° corner.
 */
function macroTurnDot(points: readonly Vec2[], index: number, minSpan = 5.5): number {
  const cur = points[index];
  if (!cur) return 1;
  let back = index - 1;
  while (back > 0) {
    const candidate = points[back];
    if (candidate && dist(candidate, cur) >= minSpan) break;
    back--;
  }
  let fwd = index + 1;
  while (fwd < points.length - 1) {
    const candidate = points[fwd];
    if (candidate && dist(cur, candidate) >= minSpan) break;
    fwd++;
  }
  const prev = points[back];
  const next = points[fwd];
  if (!prev || !next) return 1;
  return turnDot(prev, cur, next);
}

/**
 * Arc-length-invariant streamline filter: damps dense pixel stair-stepping and
 * mouse tremor uniformly regardless of pointer polling rate, without shrinking
 * sparse fast curves or cutting off sharp kanji corners.
 */
function streamline(samples: readonly InkSample[], smoothLength = 2.8): InkSample[] {
  const first = samples[0];
  const last = samples.at(-1);
  if (!first || !last || samples.length <= 2) return [...samples];

  const out: InkSample[] = [first];
  for (let i = 1; i < samples.length - 1; i++) {
    const prev = out[i - 1];
    const cur = samples[i];
    if (!prev || !cur) continue;
    const isSharp = macroTurnDot(samples, i, 5) < 0.3;
    const step = dist(prev, cur);
    const alpha = isSharp ? Math.max(0.92, 1 - Math.exp(-step / smoothLength)) : 1 - Math.exp(-step / smoothLength);
    out.push({
      x: prev.x + (cur.x - prev.x) * alpha,
      y: prev.y + (cur.y - prev.y) * alpha,
      t: cur.t,
      p: cur.p,
    });
  }
  out.push(last);
  return out;
}

/** Estimate rolling pointer speed at each sample before any geometric resampling. */
function measureSpeeds(samples: readonly InkSample[]): number[] {
  const speeds: number[] = [];
  let ema = 0.22;
  for (let i = 0; i < samples.length; i++) {
    const cur = samples[i];
    if (!cur || i === 0) {
      speeds.push(ema);
      continue;
    }
    let j = i - 1;
    let arc = 0;
    while (j > 0) {
      const a = samples[j];
      const b = samples[j + 1];
      if (a && b) arc += dist(a, b);
      const dt = cur.t - (a?.t ?? cur.t);
      if ((dt >= 14 && arc >= 2) || i - j >= 6) break;
      j--;
    }
    const anchor = samples[j];
    const seg = anchor ? Math.max(arc, dist(anchor, cur)) : 0;
    const dt = anchor ? cur.t - anchor.t : 0;
    const instant = dt > 0 ? seg / Math.max(8, dt) : 0.22;
    ema = i === 1 ? instant : ema * 0.62 + instant * 0.38;
    speeds.push(ema);
  }
  return speeds;
}

/**
 * Thin dense mouse micro-steps into organic macro knots (~4.5 units apart) while
 * preserving genuine corners and endpoints, then gently relax dense interior knots
 * so mouse hand-wobble melts into continuous curvature without flattening wide arcs.
 */
function buildKnots(samples: readonly InkSample[]): Knot[] {
  const speeds = measureSpeeds(samples);
  const head = samples[0];
  const tail = samples.at(-1);
  if (!head || !tail) return [];

  const deduped: Array<{ s: InkSample; speed: number }> = [{ s: head, speed: speeds[0] ?? 0.22 }];
  for (let i = 1; i < samples.length; i++) {
    const prev = deduped.at(-1);
    const cur = samples[i];
    const speed = speeds[i] ?? 0.22;
    if (!prev || !cur) continue;
    if (dist(prev.s, cur) >= 0.2) deduped.push({ s: cur, speed });
    else if (i === samples.length - 1 && deduped.length > 1) deduped[deduped.length - 1] = { s: cur, speed };
  }
  if (deduped.length < 2) return deduped.map(({ s, speed }) => ({ ...s, speed, corner: false }));

  const firstDeduped = deduped[0];
  if (!firstDeduped) return [];

  const rawPoints = deduped.map((item) => item.s);

  // Adaptive knot spacing: collapse dense slow mouse steps, keep sparse sweeps & true turns.
  const knots: Knot[] = [{ ...firstDeduped.s, speed: firstDeduped.speed, corner: false }];
  for (let i = 1; i < deduped.length - 1; i++) {
    const lastKnot = knots.at(-1);
    const cur = deduped[i];
    if (!lastKnot || !cur) continue;
    const d = dist(lastKnot, cur.s);
    const cos = macroTurnDot(rawPoints, i, 5);
    if (d >= 4.5 || (d >= 2.2 && cos < 0.5)) {
      knots.push({ ...cur.s, speed: cur.speed, corner: false });
    }
  }
  const endItem = deduped.at(-1);
  if (endItem) {
    const prev = knots.at(-1);
    if (prev && knots.length > 2 && dist(prev, endItem.s) < 1.6) {
      knots[knots.length - 1] = { ...endItem.s, speed: endItem.speed, corner: false };
    } else {
      knots.push({ ...endItem.s, speed: endItem.speed, corner: false });
    }
  }

  // Flag genuine macro corners (> ~75° turn over >= 5.5 units) so Catmull-Rom never balloons past them.
  for (let i = 1; i < knots.length - 1; i++) {
    const cur = knots[i];
    if (cur && macroTurnDot(knots, i, 5.5) < 0.25) cur.corner = true;
  }

  // Gentle distance-weighted Laplacian relax irons out hand tremor on dense curves without flattening wide arcs.
  let relaxed = knots;
  for (let pass = 0; pass < 2; pass++) {
    const nextPass = relaxed.map((k) => ({ ...k }));
    for (let i = 1; i < relaxed.length - 1; i++) {
      const prev = relaxed[i - 1];
      const cur = relaxed[i];
      const next = relaxed[i + 1];
      const target = nextPass[i];
      if (!prev || !cur || !next || !target || cur.corner) continue;
      const span = Math.max(dist(prev, cur), dist(cur, next));
      if (span < 18 && turnDot(prev, cur, next) > 0.45) {
        const w = 0.22 * Math.exp(-span / 18);
        target.x = prev.x * w + cur.x * (1 - 2 * w) + next.x * w;
        target.y = prev.y * w + cur.y * (1 - 2 * w) + next.y * w;
      }
    }
    relaxed = nextPass;
  }
  return relaxed;
}

/** Evaluate a single point on a centripetal Catmull-Rom segment (alpha = 0.5) between p1 and p2. */
function catmullRomPoint(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, u: number): Vec2 {
  const t0 = 0;
  const t1 = t0 + Math.max(1e-3, dist(p0, p1) ** 0.5);
  const t2 = t1 + Math.max(1e-3, dist(p1, p2) ** 0.5);
  const t3 = t2 + Math.max(1e-3, dist(p2, p3) ** 0.5);
  const t = t1 + (t2 - t1) * u;

  const lerp = (a: Vec2, b: Vec2, ta: number, tb: number): Vec2 => {
    const w = (t - ta) / Math.max(1e-5, tb - ta);
    return { x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w };
  };

  const a1 = lerp(p0, p1, t0, t1);
  const a2 = lerp(p1, p2, t1, t2);
  const a3 = lerp(p2, p3, t2, t3);
  const b1 = lerp(a1, a2, t0, t2);
  const b2 = lerp(a2, a3, t1, t3);
  return lerp(b1, b2, t1, t2);
}

/**
 * Sample a smooth spine along the corner-aware centripetal Catmull-Rom spline.
 * Sparse curved mouse sweeps become flowing organic arcs; sharp corners split
 * cleanly so straight strokes into a 90° bend never bulge outward.
 */
function sampleSpline(knots: readonly Knot[], stepSize = 1.25): SpinePoint[] {
  const first = knots[0];
  if (!first) return [];
  if (knots.length === 1) return [{ x: first.x, y: first.y, speed: first.speed, p: first.p, corner: false }];

  const spine: SpinePoint[] = [{ x: first.x, y: first.y, speed: first.speed, p: first.p, corner: false }];
  for (let i = 0; i < knots.length - 1; i++) {
    const p1 = knots[i];
    const p2 = knots[i + 1];
    if (!p1 || !p2) continue;

    // Split spline tangents at genuine corners and at stroke endpoints.
    const prevKnot = i > 0 && !p1.corner ? knots[i - 1] : undefined;
    const nextKnot = i + 2 < knots.length && !p2.corner ? knots[i + 2] : undefined;
    const p0: Vec2 = prevKnot ?? { x: 2 * p1.x - p2.x, y: 2 * p1.y - p2.y };
    const p3: Vec2 = nextKnot ?? { x: 2 * p2.x - p1.x, y: 2 * p2.y - p1.y };

    const chord = dist(p1, p2);
    const steps = Math.max(2, Math.min(30, Math.ceil(chord / stepSize)));
    for (let s = 1; s <= steps; s++) {
      const u = s / steps;
      const pt = s === steps ? { x: p2.x, y: p2.y } : catmullRomPoint(p0, p1, p2, p3, u);
      spine.push({
        x: pt.x,
        y: pt.y,
        speed: p1.speed + (p2.speed - p1.speed) * u,
        p: p1.p + (p2.p - p1.p) * u,
        corner: s === steps && p2.corner,
      });
    }
  }
  return spine;
}

/** Smooth centerline SVG path (quadratic Bézier through midpoints) for `checkWriting`. */
export function inkCenterline(samples: readonly InkSample[]): string {
  const pts = streamline(samples, 1.8);
  const first = pts[0];
  const last = pts.at(-1);
  if (!first || !last) return '';
  if (pts.length === 1) return `M${fmt(first.x)},${fmt(first.y)} L${fmt(first.x)},${fmt(first.y)}`;
  if (pts.length === 2) return `M${fmt(first.x)},${fmt(first.y)} L${fmt(last.x)},${fmt(last.y)}`;
  let d = `M${fmt(first.x)},${fmt(first.y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const cur = pts[i];
    const next = pts[i + 1];
    if (!cur || !next) continue;
    d += ` Q${fmt(cur.x)},${fmt(cur.y)} ${fmt((cur.x + next.x) / 2)},${fmt((cur.y + next.y) / 2)}`;
  }
  return `${d} L${fmt(last.x)},${fmt(last.y)}`;
}

function unitVec(dx: number, dy: number, fallback: Vec2): Vec2 {
  const len = Math.hypot(dx, dy);
  return len > 1e-4 ? { x: dx / len, y: dy / len } : fallback;
}

/** Closed variable-width brush silhouette with smooth spline curves, rounded caps, and organic tapers. */
export function inkRibbon(samples: readonly InkSample[]): string {
  const smoothed = streamline(samples, 2.8);
  const head = smoothed[0];
  if (!head) return '';

  let rawLength = 0;
  for (let i = 1; i < smoothed.length; i++) {
    const a = smoothed[i - 1];
    const b = smoothed[i];
    if (a && b) rawLength += dist(a, b);
  }

  // A short tap or tiny dot renders as a crisp round ink dab.
  if (smoothed.length < 2 || rawLength < 0.75) return dotPath(head);

  const knots = buildKnots(smoothed);
  const spine = sampleSpline(knots, 1.25);
  if (spine.length < 2) return dotPath(head);

  const arc = [0];
  for (let i = 1; i < spine.length; i++) {
    const a = spine[i - 1];
    const b = spine[i];
    arc.push((arc[i - 1] ?? 0) + (a && b ? dist(a, b) : 0));
  }
  const totalLength = arc.at(-1) ?? 0;
  if (totalLength < 0.75) return dotPath(head);

  const hasPressure = smoothed.some((pt) => pt.p > 0 && pt.p !== 0.5);
  const exitSpeed = spine.at(-1)?.speed ?? 0.22;
  // Fast sweeps taper into a calligraphic harai tip; slow deliberate stops stay fuller (tome).
  const harai = Math.min(1, Math.max(0, (exitSpeed - 0.14) / 0.5));
  const endFloor = 0.74 - harai * 0.44;
  const endSpan = Math.min(12, totalLength * 0.36);

  const radii: number[] = [];
  let smoothR = 2.4;
  for (let i = 0; i < spine.length; i++) {
    const pt = spine[i];
    if (!pt) continue;
    let base: number;
    if (hasPressure && pt.p > 0) {
      base = 1.15 + Math.min(1, pt.p) * 2.0;
    } else {
      const thin = Math.min(1, pt.speed / 0.75);
      base = 2.8 - thin * 1.3;
    }
    smoothR = i === 0 ? base : smoothR * 0.72 + base * 0.28;

    const fromStart = arc[i] ?? 0;
    const fromEnd = totalLength - fromStart;
    const startT = Math.min(1, fromStart / Math.min(5, totalLength * 0.25));
    const startTaper = 0.8 + 0.2 * (startT * (2 - startT));
    const endT = totalLength > 4 ? Math.min(1, fromEnd / Math.max(1e-3, endSpan)) : 1;
    const endTaper = endFloor + (1 - endFloor) * (endT * (2 - endT));
    radii.push(Math.max(0.65, smoothR * startTaper * endTaper));
  }

  const left: Vec2[] = [];
  const right: Vec2[] = [];
  let lastTangent: Vec2 = { x: 1, y: 0 };

  for (let i = 0; i < spine.length; i++) {
    const pt = spine[i];
    if (!pt) continue;
    const prev = spine[i - 1];
    const next = spine[i + 1];
    const r = radii[i] ?? 2;

    if (prev && next) {
      const tIn = unitVec(pt.x - prev.x, pt.y - prev.y, lastTangent);
      const tOut = unitVec(next.x - pt.x, next.y - pt.y, tIn);
      const cos = tIn.x * tOut.x + tIn.y * tOut.y;

      if (cos < 0.35) {
        // Sharp corner / hook: round outer join + clamped inner miter prevent folding and pinching.
        const nIn: Vec2 = { x: -tIn.y, y: tIn.x };
        const nOut: Vec2 = { x: -tOut.y, y: tOut.x };
        const cross = tIn.x * tOut.y - tIn.y * tOut.x;
        const bisector = unitVec(nIn.x + nOut.x, nIn.y + nOut.y, cross >= 0 ? { x: -tIn.x, y: -tIn.y } : tIn);
        const cosHalf = Math.max(0.55, Math.sqrt(Math.max(0, (1 + cos) / 2)));
        const innerR = Math.min(r * 1.35, r / cosHalf);

        if (cross >= 0) {
          left.push({ x: pt.x + bisector.x * innerR, y: pt.y + bisector.y * innerR });
          right.push({ x: pt.x - nIn.x * r, y: pt.y - nIn.y * r });
          const outerMid = unitVec(-nIn.x - nOut.x, -nIn.y - nOut.y, tIn);
          right.push({ x: pt.x + outerMid.x * r, y: pt.y + outerMid.y * r });
          right.push({ x: pt.x - nOut.x * r, y: pt.y - nOut.y * r });
        } else {
          left.push({ x: pt.x + nIn.x * r, y: pt.y + nIn.y * r });
          const outerMid = unitVec(nIn.x + nOut.x, nIn.y + nOut.y, tIn);
          left.push({ x: pt.x + outerMid.x * r, y: pt.y + outerMid.y * r });
          left.push({ x: pt.x + nOut.x * r, y: pt.y + nOut.y * r });
          right.push({ x: pt.x - bisector.x * innerR, y: pt.y - bisector.y * innerR });
        }
        lastTangent = tOut;
        continue;
      }

      const tangent = unitVec(tIn.x + tOut.x, tIn.y + tOut.y, tOut);
      lastTangent = tangent;
      const nx = -tangent.y;
      const ny = tangent.x;
      left.push({ x: pt.x + nx * r, y: pt.y + ny * r });
      right.push({ x: pt.x - nx * r, y: pt.y - ny * r });
    } else {
      const tangent = next
        ? unitVec(next.x - pt.x, next.y - pt.y, lastTangent)
        : prev
          ? unitVec(pt.x - prev.x, pt.y - prev.y, lastTangent)
          : lastTangent;
      lastTangent = tangent;
      const nx = -tangent.y;
      const ny = tangent.x;
      left.push({ x: pt.x + nx * r, y: pt.y + ny * r });
      right.push({ x: pt.x - nx * r, y: pt.y - ny * r });
    }
  }

  const leftFirst = left[0];
  const leftLast = left.at(-1);
  const rightFirst = right[0];
  const rightLast = right.at(-1);
  if (!leftFirst || !leftLast || !rightFirst || !rightLast) return dotPath(head);

  const startR = radii[0] ?? 2;
  const endR = radii.at(-1) ?? 1.2;

  // Closed contour with quadratic Bézier midpoints along both flanks and true semicircular caps.
  const parts: string[] = [`M${fmt(leftFirst.x)},${fmt(leftFirst.y)}`];
  for (let i = 1; i < left.length; i++) {
    const prev = left[i - 1];
    const cur = left[i];
    if (prev && cur) {
      parts.push(`Q${fmt(prev.x)},${fmt(prev.y)} ${fmt((prev.x + cur.x) / 2)},${fmt((prev.y + cur.y) / 2)}`);
    }
  }
  parts.push(`L${fmt(leftLast.x)},${fmt(leftLast.y)}`);
  parts.push(`A${fmt(endR)},${fmt(endR)} 0 0,0 ${fmt(rightLast.x)},${fmt(rightLast.y)}`);

  for (let i = right.length - 2; i >= 0; i--) {
    const prev = right[i + 1];
    const cur = right[i];
    if (prev && cur) {
      parts.push(`Q${fmt(prev.x)},${fmt(prev.y)} ${fmt((prev.x + cur.x) / 2)},${fmt((prev.y + cur.y) / 2)}`);
    }
  }
  parts.push(`L${fmt(rightFirst.x)},${fmt(rightFirst.y)}`);
  parts.push(`A${fmt(startR)},${fmt(startR)} 0 0,0 ${fmt(leftFirst.x)},${fmt(leftFirst.y)} Z`);
  return parts.join(' ');
}
