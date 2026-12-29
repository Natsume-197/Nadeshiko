export const writingLevels = ['manual', 'relaxed', 'standard', 'strict'] as const;
export type WritingLevel = (typeof writingLevels)[number];

export interface WritingOptions {
  /** Target character (enables confusable-kanji hints such as 未→末, 土→士, 午→牛). */
  character?: string;
  /** Whether stroke order and direction count as mistakes; defaults to `level !== 'relaxed'`. */
  checkOrder?: boolean;
}

export type WritingIssue =
  | { kind: 'different' }
  | { kind: 'count'; actual: number; expected: number }
  | { kind: 'missing'; stroke: number }
  | { kind: 'extra'; stroke: number }
  | { kind: 'order' | 'direction' | 'shape' | 'length' | 'hook'; stroke: number }
  | { kind: 'shorter'; stroke: number; other: number; looksLike?: string }
  | { kind: 'crossing' | 'noCrossing'; stroke: number; other: number; looksLike?: string };

export type Correction =
  | { kind: 'correct' | 'manual'; mistakes?: number[]; referenceMistakes?: number[]; issues?: WritingIssue[] }
  | (WritingIssue & {
      /** 1-based drawn stroke indices highlighted in red on the learner's pad. */
      mistakes: number[];
      /** 1-based reference stroke indices highlighted in red on the solution diagram. */
      referenceMistakes: number[];
      /** All detected issues, ordered by priority (`issues[0]` matches the top-level fields). */
      issues: WritingIssue[];
    });

type Point = { x: number; y: number };
type Stroke = readonly Point[];

/** Known Japanese confusable pairs keyed by character and structural rule kind. */
const PROPORTION_CONFUSABLES: Record<string, string> = {
  未: '末',
  末: '未',
  土: '士',
  士: '土',
  天: '夫',
  夫: '天',
  干: '千',
  千: '干',
};

const CROSSING_CONFUSABLES: Record<string, { missing?: string; extra?: string }> = {
  牛: { missing: '午' },
  午: { extra: '牛' },
  夫: { missing: '天' },
  天: { extra: '夫' },
  力: { missing: '刀' },
  刀: { extra: '力' },
  由: { missing: '日' },
  日: { extra: '由' },
  申: { missing: '甲' },
  甲: { extra: '申' },
  // Not 人/入 nor 己/已/巳: no stroke crosses another in them, they differ in which stroke leads or how far one closes.
};

// Sample by arc length so a slow finger, a quick stylus and a KanjiVG curve
// all have the same weight. The paths stay on the device.
function sample(path: SVGPathElement, d: string): Stroke {
  path.setAttribute('d', d);
  const length = path.getTotalLength();
  if (!Number.isFinite(length) || length <= 0) return [];
  return Array.from({ length: 17 }, (_, i) => path.getPointAtLength((i * length) / 16));
}

export function checkWriting(
  ink: string[],
  paths: string[],
  level: WritingLevel,
  options?: WritingOptions,
): Correction {
  if (!paths.length || level === 'manual') return { kind: 'manual' };
  if (!ink.length) {
    const issue: WritingIssue = { kind: 'count', actual: 0, expected: paths.length };
    return { ...issue, mistakes: [], referenceMistakes: [], issues: [issue] };
  }
  try {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const reference = paths.map((d) => sample(path, d));
    if (reference.some((line) => !line.length)) {
      if (ink.length !== paths.length) {
        const issue: WritingIssue = { kind: 'count', actual: ink.length, expected: paths.length };
        return { ...issue, mistakes: [], referenceMistakes: [], issues: [issue] };
      }
      return { kind: 'manual' };
    }
    return compareWriting(
      ink.map((d) => sample(path, d)),
      reference,
      level,
      options,
    );
  } catch {
    // Missing SVG geometry (e.g. an older web view) still checks stroke count before falling back to manual.
    if (ink.length !== paths.length) {
      const issue: WritingIssue = { kind: 'count', actual: ink.length, expected: paths.length };
      return { ...issue, mistakes: [], referenceMistakes: [], issues: [issue] };
    }
    return { kind: 'manual' };
  }
}

// Align the whole character in one shared frame so relative positions and lengths
// distinguish pairs such as 土 and 士. Blending centroid/RMS with the bounding
// box prevents one extended tail from shifting every other stroke, while a small
// capped aspect-ratio slack forgives writing narrow glyphs (e.g. 月) slightly wider.
function normalize(lines: Stroke[], targetAspect?: number) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (const line of lines) {
    for (const p of line) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      sumX += p.x;
      sumY += p.y;
      count++;
    }
  }
  if (!count) return { lines, aspect: 0 };
  const width = maxX - minX;
  const height = maxY - minY;
  const meanX = sumX / count;
  const meanY = sumY / count;
  const cx = (meanX + (minX + maxX) / 2) / 2;
  const cy = (meanY + (minY + maxY) / 2) / 2;
  let sumSq = 0;
  for (const line of lines) {
    for (const p of line) {
      const dx = p.x - meanX;
      const dy = p.y - meanY;
      sumSq += dx * dx + dy * dy;
    }
  }
  const rms = Math.sqrt(sumSq / count);
  const span = (Math.max(width, height) + rms * 2.5) / 2;
  const scale = 90 / Math.max(32, span);
  const aspect = width >= 20 && height >= 20 ? width / height : 0;
  const adjust = targetAspect && aspect ? Math.min(1.14, Math.max(1 / 1.14, Math.sqrt(targetAspect / aspect))) : 1;
  return {
    aspect,
    lines: lines.map((line) =>
      line.map((p) => ({
        x: (p.x - cx) * scale * adjust,
        y: ((p.y - cy) * scale) / adjust,
      })),
    ),
  };
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
function lengthOf(line: Stroke) {
  let length = 0;
  let previous: Point | undefined;
  for (const point of line) {
    if (previous) length += distance(previous, point);
    previous = point;
  }
  return length;
}

// Banded monotonic DTW (±2 samples): tolerates natural corner timing and
// optional calligraphic hooks (hane) while remaining strictly directional so
// reversed strokes and scribbles still score high.
function alignedGaps(line: Stroke, model: Stroke, band = 2): number[] {
  const n = line.length;
  const m = model.length;
  const cost = Array.from({ length: n }, () => new Float64Array(m).fill(Infinity));
  const parent = Array.from({ length: n }, () => new Int8Array(m));

  for (let i = 0; i < n; i++) {
    const li = line[i];
    const row = cost[i];
    const pRow = parent[i];
    if (!li || !row || !pRow) continue;
    const jStart = Math.max(0, i - band);
    const jEnd = Math.min(m - 1, i + band);
    for (let j = jStart; j <= jEnd; j++) {
      const mj = model[j];
      if (!mj) continue;
      const d = distance(li, mj);
      if (i === 0 && j === 0) {
        row[0] = d;
        continue;
      }
      let best = Infinity;
      let dir = 0;
      const diag = i > 0 && j > 0 ? (cost[i - 1]?.[j - 1] ?? Infinity) : Infinity;
      if (diag < best) {
        best = diag;
        dir = 0;
      }
      const up = i > 0 ? (cost[i - 1]?.[j] ?? Infinity) : Infinity;
      if (up < best) {
        best = up;
        dir = 1;
      }
      const left = j > 0 ? (row[j - 1] ?? Infinity) : Infinity;
      if (left < best) {
        best = left;
        dir = 2;
      }
      row[j] = best + (dir === 0 ? d : d * 1.12);
      pRow[j] = dir;
    }
  }

  const gaps: number[] = [];
  let i = n - 1;
  let j = m - 1;
  while (i >= 0 && j >= 0) {
    const li = line[i];
    const mj = model[j];
    if (li && mj) gaps.push(distance(li, mj));
    if (i === 0 && j === 0) break;
    const dir = parent[i]?.[j] ?? 0;
    if (dir === 0) {
      i--;
      j--;
    } else if (dir === 1) {
      i--;
    } else {
      j--;
    }
  }
  return gaps;
}

interface StrokeScore {
  total: number;
  /** Pure path/direction error without length penalty, used to separate length errors from shape errors. */
  shapeOnly: number;
  length: number;
  target: number;
}

function scoreStroke(line: Stroke, model: Stroke): StrokeScore {
  const length = lengthOf(line);
  const target = lengthOf(model);
  if (length < 2 || target < 1) return { total: Infinity, shapeOnly: Infinity, length, target };
  const gaps = alignedGaps(line, model, 2);
  if (!gaps.length) return { total: Infinity, shapeOnly: Infinity, length, target };
  const mean = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
  const sorted = [...gaps].sort((a, b) => a - b);
  const peak = sorted[Math.max(0, sorted.length - 2)] ?? mean;

  const start = line[0];
  const end = line.at(-1);
  const first = model[0];
  const last = model.at(-1);
  if (!start || !end || !first || !last) return { total: Infinity, shapeOnly: Infinity, length, target };
  const outerHeading = Math.hypot(
    (end.x - start.x) / length - (last.x - first.x) / target,
    (end.y - start.y) / length - (last.y - first.y) / target,
  );
  const lInA = line[2] ?? start;
  const lInB = line[line.length - 3] ?? end;
  const mInA = model[2] ?? first;
  const mInB = model[model.length - 3] ?? last;
  const innerHeading = Math.hypot(
    (lInB.x - lInA.x) / length - (mInB.x - mInA.x) / target,
    (lInB.y - lInA.y) / length - (mInB.y - mInA.y) / target,
  );
  const heading = (outerHeading + innerHeading) / 2;

  const dotFactor = Math.min(1, target / 22);
  const shapeOnly = mean * 0.72 + peak * 0.28 + (3 + 4 * dotFactor) * heading;

  const shortStroke = target < 24;
  const minLen = Math.max(2, target * (shortStroke ? 0.22 : 0.35));
  const maxLen = shortStroke ? Math.max(target * 2.8, target + 24) : target * 2.4;
  if (length < minLen || length > maxLen) return { total: Infinity, shapeOnly, length, target };

  const ratio = Math.abs(Math.log(length / target));
  const lengthPenalty = 3 * ratio + 20 * dotFactor * Math.max(0, ratio - 0.25);
  return { total: shapeOnly + lengthPenalty, shapeOnly, length, target };
}

const error = (line: Stroke, model: Stroke) => scoreStroke(line, model).total;

/**
 * Exact minimum-cost rectangular assignment (Hungarian algorithm, O(N²·M)) that
 * matches as many drawn strokes to distinct reference strokes as possible within
 * `maxCost`, breaking ties in favor of in-order matches.
 */
function assignStrokes(costs: number[][], maxCost: number): number[] {
  const n = costs.length;
  const m = costs[0]?.length ?? 0;
  if (!n || !m) return Array(n).fill(-1);

  // Pad to square K×K with dummy "unmatched" slots costing `unmatchedCost` so
  // maximizing matches is always prioritized over small cost differences.
  const k = Math.max(n, m);
  const unmatchedCost = maxCost + 1000;
  const matrix: number[][] = Array.from({ length: k }, (_, i) =>
    Array.from({ length: k }, (_, j) => {
      if (i < n && j < m) {
        const c = costs[i]?.[j] ?? Infinity;
        if (c <= maxCost) return c + Math.abs(i - j) * 0.02;
      }
      return unmatchedCost;
    }),
  );

  const u = new Float64Array(k + 1);
  const v = new Float64Array(k + 1);
  const p = new Int32Array(k + 1);
  const way = new Int32Array(k + 1);

  for (let i = 1; i <= k; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(k + 1).fill(Infinity);
    const used = new Uint8Array(k + 1);
    do {
      used[j0] = 1;
      const i0 = p[j0] ?? 0;
      let delta = Infinity;
      let j1 = 0;
      const row = matrix[i0 - 1];
      for (let j = 1; j <= k; j++) {
        if (used[j]) continue;
        const cur = (row?.[j - 1] ?? unmatchedCost) - (u[i0] ?? 0) - (v[j] ?? 0);
        if (cur < (minv[j] ?? Infinity)) {
          minv[j] = cur;
          way[j] = j0;
        }
        if ((minv[j] ?? Infinity) < delta) {
          delta = minv[j] ?? Infinity;
          j1 = j;
        }
      }
      for (let j = 0; j <= k; j++) {
        if (used[j]) {
          const pj = p[j] ?? 0;
          u[pj] = (u[pj] ?? 0) + delta;
          v[j] = (v[j] ?? 0) - delta;
        } else {
          minv[j] = (minv[j] ?? 0) - delta;
        }
      }
      j0 = j1;
    } while ((p[j0] ?? 0) !== 0);

    do {
      const j1 = way[j0] ?? 0;
      p[j0] = p[j1] ?? 0;
      j0 = j1;
    } while (j0 !== 0);
  }

  const assigned = Array<number>(n).fill(-1);
  for (let j = 1; j <= m; j++) {
    const i = (p[j] ?? 0) - 1;
    if (i >= 0 && i < n && (costs[i]?.[j - 1] ?? Infinity) <= maxCost) {
      assigned[i] = j - 1;
    }
  }
  return assigned;
}

// --- Structural geometry helpers (crossings, parallel proportions, hane hooks) ---

function segmentsCross(a1: Point, a2: Point, b1: Point, b2: Point, minSin: number): boolean {
  const dax = a2.x - a1.x;
  const day = a2.y - a1.y;
  const dbx = b2.x - b1.x;
  const dby = b2.y - b1.y;
  const denom = dax * dby - day * dbx;
  const la = Math.hypot(dax, day);
  const lb = Math.hypot(dbx, dby);
  if (la < 1e-4 || lb < 1e-4) return false;
  if (Math.abs(denom) / (la * lb) < minSin) return false;
  const t = ((b1.x - a1.x) * dby - (b1.y - a1.y) * dbx) / denom;
  const u = ((b1.x - a1.x) * day - (b1.y - a1.y) * dax) / denom;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

function polylinesCross(a: Stroke, b: Stroke, minSin = 0.4): boolean {
  for (let i = 1; i < a.length; i++) {
    const a1 = a[i - 1];
    const a2 = a[i];
    if (!a1 || !a2) continue;
    for (let j = 1; j < b.length; j++) {
      const b1 = b[j - 1];
      const b2 = b[j];
      if (b1 && b2 && segmentsCross(a1, a2, b1, b2, minSin)) return true;
    }
  }
  return false;
}

function straightUnitHeading(line: Stroke): Point | null {
  const first = line[0];
  const last = line.at(-1);
  if (!first || !last) return null;
  const len = lengthOf(line);
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const chord = Math.hypot(dx, dy);
  // Only classify as a bar when the stroke is mostly straight (chord >= 88% of arc length).
  if (len < 22 || chord < len * 0.88) return null;
  return { x: dx / chord, y: dy / chord };
}

/** Detect whether a reference stroke ends with a sharp calligraphic hook (hane). */
function referenceHookDirection(model: Stroke): { body: Point; hook: Point } | null {
  if (lengthOf(model) < 32 || model.length < 17) return null;
  const b0 = model[8];
  const b1 = model[13];
  const h0 = model[14];
  const h1 = model[16];
  if (!b0 || !b1 || !h0 || !h1) return null;
  const bl = distance(b0, b1);
  const hl = distance(h0, h1);
  if (bl < 8 || hl < 4.5) return null;
  const body = { x: (b1.x - b0.x) / bl, y: (b1.y - b0.y) / bl };
  const hook = { x: (h1.x - h0.x) / hl, y: (h1.y - h0.y) / hl };
  const turn = body.x * hook.x + body.y * hook.y;
  // Genuine hane turns back sharply (> ~100° from the stem direction).
  return turn < -0.2 ? { body, hook } : null;
}

function drawnHasHook(line: Stroke, refHook: { body: Point; hook: Point }): boolean {
  for (let i = 11; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[line.length - 1];
    if (!a || !b) continue;
    const len = distance(a, b);
    if (len < 2.2) continue;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    const towardHook = ux * refHook.hook.x + uy * refHook.hook.y;
    const awayFromBody = ux * refHook.body.x + uy * refHook.body.y;
    if (towardHook > 0.35 && awayFromBody < 0.25) return true;
  }
  return false;
}

/** Mean distance from every point in `shorter` to its closest point on `longer`. */
function meanNearestDistance(shorter: Stroke, longer: Stroke): number {
  let sum = 0;
  for (const p of shorter) {
    let best = Infinity;
    for (const q of longer) {
      const d = distance(p, q);
      if (d < best) best = d;
    }
    sum += best;
  }
  return shorter.length ? sum / shorter.length : Infinity;
}

/** Detect if a stroke failed primarily because it sticks out or stops short rather than wrong path/scribble. */
function isPrimarilyLengthError(line: Stroke, model: Stroke): boolean {
  const len = lengthOf(line);
  const target = lengthOf(model);
  if (target < 24 || len < 2) return false;
  if (len >= target * 0.62 && len <= target * 1.55) return false;
  const lFirst = line[0];
  const lLast = line.at(-1);
  const mFirst = model[0];
  const mLast = model.at(-1);
  if (!lFirst || !lLast || !mFirst || !mLast) return false;
  const lChord = Math.max(1, distance(lFirst, lLast));
  const mChord = Math.max(1, distance(mFirst, mLast));
  // Scribbles/zigzags have much higher arc-to-chord ratio than the reference and must remain shape errors.
  if (len / lChord > (target / mChord) * 1.25) return false;
  const heading = Math.hypot(
    (lLast.x - lFirst.x) / lChord - (mLast.x - mFirst.x) / mChord,
    (lLast.y - lFirst.y) / lChord - (mLast.y - mFirst.y) / mChord,
  );
  if (heading > 0.45) return false;
  // The shorter polyline must lie tightly along the longer polyline's actual path.
  const overlap = len < target ? meanNearestDistance(line, model) : meanNearestDistance(model, line);
  return overlap <= 8.5;
}

function resampleStroke(pts: Stroke, count = 17): Stroke {
  const arc = [0];
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const cur = pts[i];
    arc.push((arc[i - 1] ?? 0) + (prev && cur ? distance(prev, cur) : 0));
  }
  const total = arc.at(-1) ?? 0;
  if (total <= 0) return [];
  return Array.from({ length: count }, (_, s) => {
    const target = (s * total) / (count - 1);
    let idx = 1;
    while (idx < arc.length - 1 && (arc[idx] ?? 0) < target) idx++;
    const a = arc[idx - 1] ?? 0;
    const b = arc[idx] ?? a;
    const k = b > a ? (target - a) / (b - a) : 0;
    const p0 = pts[idx - 1] ?? { x: 0, y: 0 };
    const p1 = pts[idx] ?? p0;
    return { x: p0.x + (p1.x - p0.x) * k, y: p0.y + (p1.y - p0.y) * k };
  });
}

/** Detect if a strict-mode unmatched stroke actually matches the stem cleanly and only omitted the hane hook. */
function isMissingHookError(line: Stroke, model: Stroke, tolerance: number): boolean {
  const refHook = referenceHookDirection(model);
  if (!refHook || drawnHasHook(line, refHook)) return false;
  const stem = resampleStroke(model.slice(0, 14));
  return stem.length > 0 && error(line, stem) <= tolerance * 1.2;
}

/** Classify whether a stroke's length matches the other parallel bar badly enough to look like a confusable kanji. */
function checkParallelProportions(
  lines: Stroke[],
  model: Stroke[],
  drawnOfRef: number[],
  character: string | undefined,
  level: Exclude<WritingLevel, 'manual'>,
): { issues: WritingIssue[]; mistakes: number[]; referenceMistakes: number[] } {
  const issues: WritingIssue[] = [];
  const mistakes: number[] = [];
  const referenceMistakes: number[] = [];
  const invertRatio = level === 'strict' ? 1.02 : 1.06;
  const headings = model.map(straightUnitHeading);
  const modelLens = model.map(lengthOf);

  for (let a = 0; a < model.length; a++) {
    const ha = headings[a];
    const da = drawnOfRef[a] ?? -1;
    if (!ha || da < 0) continue;
    const la = lines[da];
    if (!la) continue;
    const lenA = modelLens[a] ?? 0;

    for (let b = a + 1; b < model.length; b++) {
      const hb = headings[b];
      const db = drawnOfRef[b] ?? -1;
      if (!hb || db < 0) continue;
      const lb = lines[db];
      if (!lb) continue;
      const lenB = modelLens[b] ?? 0;
      if (Math.abs(ha.x * hb.x + ha.y * hb.y) < 0.9) continue;

      const drawnLenA = lengthOf(la);
      const drawnLenB = lengthOf(lb);
      if (lenA < lenB * 0.78 && drawnLenA > drawnLenB * invertRatio) {
        const looksLike = character ? PROPORTION_CONFUSABLES[character] : undefined;
        issues.push({ kind: 'shorter', stroke: da + 1, other: db + 1, ...(looksLike ? { looksLike } : {}) });
        mistakes.push(da + 1);
        referenceMistakes.push(a + 1);
      } else if (lenB < lenA * 0.78 && drawnLenB > drawnLenA * invertRatio) {
        const looksLike = character ? PROPORTION_CONFUSABLES[character] : undefined;
        issues.push({ kind: 'shorter', stroke: db + 1, other: da + 1, ...(looksLike ? { looksLike } : {}) });
        mistakes.push(db + 1);
        referenceMistakes.push(b + 1);
      }
    }
  }
  return { issues, mistakes, referenceMistakes };
}

function trimByArc(line: Stroke, minFraction: number, minUnits: number): Stroke {
  const len = lengthOf(line);
  if (len <= 0 || line.length < 5) return [];
  const trim = Math.max(len * minFraction, minUnits);
  if (trim * 2 >= len) return [];
  const startIdx = Math.min(line.length - 2, Math.ceil((trim / len) * (line.length - 1)));
  const endIdx = Math.max(startIdx + 1, line.length - 1 - Math.ceil((trim / len) * (line.length - 1)));
  return line.slice(startIdx, endIdx + 1);
}

/** Check genuine interior crossings (missing crossings such as 牛/力/夫 and forbidden crossings such as 午/刀/天). */
function checkCrossings(
  lines: Stroke[],
  model: Stroke[],
  drawnOfRef: number[],
  character: string | undefined,
): { issues: WritingIssue[]; mistakes: number[]; referenceMistakes: number[] } {
  const issues: WritingIssue[] = [];
  const mistakes: number[] = [];
  const referenceMistakes: number[] = [];
  const conf = character ? CROSSING_CONFUSABLES[character] : undefined;

  for (let a = 0; a < model.length; a++) {
    const ma = model[a];
    const da = drawnOfRef[a] ?? -1;
    const la = da >= 0 ? lines[da] : undefined;
    if (!ma || !la || ma.length < 10 || la.length < 10) continue;
    const maCore = trimByArc(ma, 0.12, 4.5);
    const laInner = la.slice(1, -1);
    const laDeep = trimByArc(la, 0.16, 7.5);

    for (let b = a + 1; b < model.length; b++) {
      const mb = model[b];
      const db = drawnOfRef[b] ?? -1;
      const lb = db >= 0 ? lines[db] : undefined;
      if (!mb || !lb || mb.length < 10 || lb.length < 10) continue;
      const mbCore = trimByArc(mb, 0.12, 4.5);
      const lbInner = lb.slice(1, -1);
      const lbDeep = trimByArc(lb, 0.16, 7.5);

      const refCrosses = maCore.length >= 2 && mbCore.length >= 2 && polylinesCross(maCore, mbCore, 0.42);
      if (refCrosses) {
        // Require a genuine interior crossing (not merely touching at a T-junction endpoint like 午 vs 牛).
        const userCrosses = polylinesCross(laInner, lbInner, 0.25);
        if (!userCrosses) {
          issues.push({
            kind: 'crossing',
            stroke: Math.min(da, db) + 1,
            other: Math.max(da, db) + 1,
            ...(conf?.missing ? { looksLike: conf.missing } : {}),
          });
          mistakes.push(da + 1, db + 1);
          referenceMistakes.push(a + 1, b + 1);
        }
      } else {
        // Flag a forbidden crossing only when reference strokes never cross near their interiors
        // and the drawn strokes clearly penetrate >= 7.5 normalized units past each other.
        const refNearCross = polylinesCross(ma.slice(1, -1), mb.slice(1, -1), 0.35);
        if (!refNearCross && laDeep.length >= 2 && lbDeep.length >= 2 && polylinesCross(laDeep, lbDeep, 0.45)) {
          issues.push({
            kind: 'noCrossing',
            stroke: Math.min(da, db) + 1,
            other: Math.max(da, db) + 1,
            ...(conf?.extra ? { looksLike: conf.extra } : {}),
          });
          mistakes.push(da + 1, db + 1);
          referenceMistakes.push(a + 1, b + 1);
        }
      }
    }
  }
  return { issues, mistakes, referenceMistakes };
}

function finalize(issues: WritingIssue[], rawMistakes: number[], rawRefMistakes: number[] = []): Correction {
  const first = issues[0];
  if (!first) return { kind: 'correct' };
  const mistakes = [...new Set(rawMistakes)].sort((a, b) => a - b);
  const referenceMistakes = [...new Set(rawRefMistakes)].sort((a, b) => a - b);
  return { ...first, mistakes, referenceMistakes, issues };
}

/** Each stroke has the same number of samples, from the pen going down to lifting. */
export function compareWriting(
  ink: Stroke[],
  reference: Stroke[],
  level: Exclude<WritingLevel, 'manual'>,
  options?: WritingOptions,
): Correction {
  if (!reference.length) return { kind: 'manual' };
  if (!ink.length) {
    const issue: WritingIssue = { kind: 'count', actual: 0, expected: reference.length };
    return { ...issue, mistakes: [], referenceMistakes: [], issues: [issue] };
  }
  const emptyIdx = ink.findIndex((line) => line.length < 2);
  if (emptyIdx !== -1 && ink.length === reference.length) {
    const issue: WritingIssue = { kind: 'shape', stroke: emptyIdx + 1 };
    return { ...issue, mistakes: [emptyIdx + 1], referenceMistakes: [emptyIdx + 1], issues: [issue] };
  }

  const checkOrder = options?.checkOrder ?? level !== 'relaxed';
  const tolerance = { relaxed: 25, standard: 19, strict: 9 }[level];
  const { lines: model, aspect } = normalize(reference);
  const { lines } = normalize(ink, level === 'strict' ? undefined : aspect);

  // Pairwise minimum (forward or reversed) cost matrix for order-independent matching.
  const either = lines.map((line) => {
    if (line.length < 2) return model.map(() => Infinity);
    const reversed = [...line].reverse();
    return model.map((target) => Math.min(error(line, target), error(reversed, target)));
  });

  // 1. Stroke count mismatches: use optimal partial assignment to pinpoint a single
  // missing or extra stroke instead of stopping at a generic count message.
  if (lines.length !== model.length) {
    const partialMax = Math.max(tolerance, 24);
    const assigned = assignStrokes(either, partialMax);
    const matchedRefs = new Set(assigned.filter((r) => r >= 0));
    const unmatchedDrawn = assigned.flatMap((r, i) => (r < 0 ? [i + 1] : []));
    const unmatchedRefs = model.flatMap((_, r) => (matchedRefs.has(r) ? [] : [r + 1]));

    if (
      lines.length === model.length - 1 &&
      unmatchedRefs.length === 1 &&
      matchedRefs.size >= Math.max(1, lines.length - 1)
    ) {
      const missingStroke = unmatchedRefs[0] ?? model.length;
      const issue: WritingIssue = { kind: 'missing', stroke: missingStroke };
      return finalize([issue], unmatchedDrawn, [missingStroke]);
    }
    if (lines.length === model.length + 1 && unmatchedDrawn.length === 1 && matchedRefs.size === model.length) {
      const extraStroke = unmatchedDrawn[0] ?? lines.length;
      const issue: WritingIssue = { kind: 'extra', stroke: extraStroke };
      return finalize([issue], [extraStroke], []);
    }
    const issue: WritingIssue = { kind: 'count', actual: lines.length, expected: model.length };
    const missingRefs = lines.length < model.length && matchedRefs.size > 0 ? unmatchedRefs : [];
    return finalize([issue], unmatchedDrawn, missingRefs);
  }

  // 2. Optimal 1-to-1 stroke assignment (ignoring order & direction) to separate
  // completely wrong characters, shape/length errors, structural errors, and order/direction.
  const assigned = assignStrokes(either, tolerance);
  const unmatchedDrawn = assigned.flatMap((r, i) => (r < 0 ? [i] : []));

  // When most strokes fail to match anything (or a 1-stroke glyph is wildly off),
  // report that it looks like a different character rather than blaming stroke 1 alone.
  const singleWildMiss = model.length === 1 && (either[0]?.[0] ?? Infinity) > Math.max(tolerance * 1.85, 34);
  const mostlyWrong = model.length >= 2 && unmatchedDrawn.length >= Math.max(2, Math.ceil(model.length * 0.6));
  if (singleWildMiss || mostlyWrong) {
    const allBad = unmatchedDrawn.length ? unmatchedDrawn.map((i) => i + 1) : lines.map((_, i) => i + 1);
    return finalize([{ kind: 'different' }], allBad);
  }

  const issues: WritingIssue[] = [];
  const mistakes: number[] = [];
  const referenceMistakes: number[] = [];

  // 3. Classify unmatched strokes as `hook` (strict only), `length`, or `shape`.
  if (unmatchedDrawn.length > 0) {
    const matchedRefs = new Set(assigned.filter((r) => r >= 0));
    const freeRefs = model.flatMap((_, r) => (matchedRefs.has(r) ? [] : [r]));
    for (const d of unmatchedDrawn) {
      const line = lines[d];
      const refIdx = freeRefs.includes(d) ? d : (freeRefs[0] ?? d);
      const target = model[refIdx];
      let kind: 'hook' | 'length' | 'shape' = 'shape';
      if (line && target) {
        if (level === 'strict' && isMissingHookError(line, target, tolerance)) kind = 'hook';
        else if (isPrimarilyLengthError(line, target)) kind = 'length';
      }
      issues.push({ kind, stroke: d + 1 });
      mistakes.push(d + 1);
      referenceMistakes.push(refIdx + 1);
    }
  }

  // Build ref -> drawn mapping for all matched strokes so structural checks run reliably.
  const drawnOfRef = Array<number>(model.length).fill(-1);
  for (let d = 0; d < assigned.length; d++) {
    const r = assigned[d] ?? -1;
    if (r >= 0) drawnOfRef[r] = d;
  }

  // 4. Structural checks (crossings & relative bar proportions) in standard & strict modes.
  if (level !== 'relaxed') {
    const prop = checkParallelProportions(lines, model, drawnOfRef, options?.character, level);
    issues.push(...prop.issues);
    mistakes.push(...prop.mistakes);
    referenceMistakes.push(...prop.referenceMistakes);

    const cross = checkCrossings(lines, model, drawnOfRef, options?.character);
    issues.push(...cross.issues);
    mistakes.push(...cross.mistakes);
    referenceMistakes.push(...cross.referenceMistakes);
  }

  // 5. Calligraphic hooks (hane) in strict mode only (keeps standard mode frustration-free).
  if (level === 'strict') {
    for (let r = 0; r < model.length; r++) {
      const d = drawnOfRef[r] ?? -1;
      const target = model[r];
      const line = d >= 0 ? lines[d] : undefined;
      if (!target || !line) continue;
      const refHook = referenceHookDirection(target);
      if (refHook && !drawnHasHook(line, refHook)) {
        issues.push({ kind: 'hook', stroke: d + 1 });
        mistakes.push(d + 1);
        referenceMistakes.push(r + 1);
      }
    }
  }

  // 6. Order & direction checks (when enabled) — evaluated across all matched strokes.
  if (checkOrder && unmatchedDrawn.length === 0) {
    const directFailed = lines.findIndex((line, i) => {
      const target = model[i];
      return !target || error(line, target) > tolerance;
    });

    // Detect reversed strokes (both those exceeding tolerance and short strokes clearly backwards).
    const reversedStrokes: Array<{ drawn: number; ref: number }> = [];
    for (let d = 0; d < lines.length; d++) {
      const r = assigned[d] ?? -1;
      const line = lines[d];
      const target = r >= 0 ? model[r] : undefined;
      if (!line || !target) continue;
      const fwd = error(line, target);
      const rev = error([...line].reverse(), target);
      if ((fwd > tolerance && rev <= tolerance) || (rev + 5 < fwd && rev < fwd * 0.55)) {
        reversedStrokes.push({ drawn: d + 1, ref: r + 1 });
      }
    }
    const reversedDrawnSet = new Set(reversedStrokes.map((item) => item.drawn));

    // Detect out-of-order strokes via both optimal assignment mismatch and close-pair swaps.
    const outOfOrder = new Set<number>();
    const outOfOrderRefs = new Set<number>();
    if (directFailed !== -1) {
      for (let d = 0; d < assigned.length; d++) {
        const r = assigned[d] ?? -1;
        if (r !== d && !reversedDrawnSet.has(d + 1)) {
          outOfOrder.add(d + 1);
          if (r >= 0) outOfOrderRefs.add(r + 1);
        }
      }
    }
    if (outOfOrder.size === 0) {
      for (let i = 0; i < lines.length; i++) {
        const li = lines[i];
        const mi = model[i];
        if (!li || !mi) continue;
        const eii = error(li, mi);
        for (let j = i + 1; j < lines.length; j++) {
          const lj = lines[j];
          const mj = model[j];
          if (!lj || !mj) continue;
          const inOrder = eii + error(lj, mj);
          const swapped = error(li, mj) + error(lj, mi);
          if (swapped + 7 < inOrder && swapped < inOrder * 0.55) {
            outOfOrder.add(i + 1);
            outOfOrder.add(j + 1);
            outOfOrderRefs.add(i + 1);
            outOfOrderRefs.add(j + 1);
          }
        }
      }
    }

    if (outOfOrder.size > 0) {
      const firstOrder = Math.min(...outOfOrder);
      issues.push({ kind: 'order', stroke: firstOrder });
      mistakes.push(...outOfOrder);
      referenceMistakes.push(...outOfOrderRefs);
    }
    for (const item of reversedStrokes) {
      issues.push({ kind: 'direction', stroke: item.drawn });
      mistakes.push(item.drawn);
      referenceMistakes.push(item.ref);
    }
  }

  return finalize(issues, mistakes, referenceMistakes);
}
