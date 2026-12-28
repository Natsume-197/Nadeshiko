import { describe, expect, test } from 'vitest';
import { inkCenterline, inkRibbon, type InkSample } from './kanjiInk';

const pt = (x: number, y: number, t = 0, p = 0): InkSample => ({ x, y, t, p });

function contourPoints(path: string) {
  // Strip SVG arc headers (`A rx,ry xrot large,sweep `) so only true (x, y) coordinates remain.
  const stripped = path.replace(/A[\d.-]+,[\d.-]+\s+\d+\s+[01],[01]\s+/g, '');
  return [...stripped.matchAll(/(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)/g)].map((m) => ({
    x: Number(m[1]),
    y: Number(m[2]),
  }));
}

describe('kanji ink rendering', () => {
  test('preserves sub-pixel coordinates and produces smooth quadratic Bézier centerlines', () => {
    expect(inkCenterline([])).toBe('');
    expect(inkCenterline([pt(10.42, 20.18)])).toBe('M10.42,20.18 L10.42,20.18');
    expect(inkCenterline([pt(10.25, 20.75), pt(90.5, 20.75)])).toBe('M10.25,20.75 L90.5,20.75');
    const curved = inkCenterline([pt(10, 20, 0), pt(50, 22, 16), pt(90, 60, 32)]);
    expect(curved).toContain(' Q');
    expect(curved.startsWith('M10,20 ')).toBe(true);
    expect(curved.endsWith(' L90,60')).toBe(true);
  });

  test('renders a crisp round dab for a single tap and a closed rounded ribbon for strokes', () => {
    expect(inkRibbon([])).toBe('');
    const dot = inkRibbon([pt(50, 50, 0)]);
    expect(dot).toContain('a2.35,2.35 0 1,0');
    expect(dot.endsWith(' Z')).toBe(true);

    const stroke = inkRibbon([pt(10, 50, 0), pt(90, 50, 120)]);
    expect(stroke.startsWith('M10,')).toBe(true);
    expect(stroke).toContain(' Q');
    expect(stroke).toContain(' A');
    expect(stroke.endsWith(' Z')).toBe(true);
    expect(stroke).not.toContain('NaN');
  });

  test('curves sparse fast mouse sweeps smoothly instead of drawing straight chords', () => {
    // 4 sparse samples along an upward arch: linear chords stay at y = 30 across x in [40, 70].
    const arch = inkRibbon([pt(10, 70, 0), pt(40, 30, 18), pt(70, 30, 36), pt(95, 70, 54)]);
    const coords = contourPoints(arch);
    // Near the crown x in [48, 62], the Catmull-Rom spline must arch smoothly above y = 30.
    const crownYs = coords.filter((c) => c.x >= 48 && c.x <= 62).map((c) => c.y);
    expect(Math.min(...crownYs)).toBeLessThan(26);
    expect(arch).not.toContain('NaN');
  });

  test('keeps sharp 90-degree kanji corners crisp without ballooning past the corner', () => {
    const corner = inkRibbon([pt(20, 20, 0), pt(50, 20, 60), pt(80, 20, 120), pt(80, 55, 180), pt(80, 90, 240)]);
    const coords = contourPoints(corner);
    // Should never bow far above y = 20 or far right of x = 80 (only stroke radius ~2.8).
    expect(Math.min(...coords.map((c) => c.y))).toBeGreaterThan(15);
    expect(Math.max(...coords.map((c) => c.x))).toBeLessThan(85);
    expect(corner).not.toContain('NaN');
  });

  test('smooths pixel-quantized diagonal mouse stair-stepping without false corners', () => {
    // Simulate integer-pixel mouse steps along a gentle circular arc (stair-stepped dx/dy).
    const stairStepped: InkSample[] = [];
    for (let i = 0; i <= 36; i++) {
      const angle = (Math.PI * 0.75 * i) / 36;
      stairStepped.push(pt(Math.round(55 + Math.cos(angle) * 30), Math.round(55 + Math.sin(angle) * 30), i * 16));
    }
    const ribbon = inkRibbon(stairStepped);
    const coords = contourPoints(ribbon);
    // Contour points along the arc must stay smoothly near radius ~30 ± 4 around (55, 55), with no corner spikes.
    const radii = coords.map((c) => Math.hypot(c.x - 55, c.y - 55));
    expect(Math.min(...radii)).toBeGreaterThan(24);
    expect(Math.max(...radii)).toBeLessThan(36);
    expect(ribbon).not.toContain('NaN');
  });

  test('thins fast sweeps more than slow deliberate strokes and responds to stylus pressure', () => {
    const midWidth = (path: string) => {
      const ys = contourPoints(path).map((c) => c.y);
      return Math.max(...ys) - Math.min(...ys);
    };
    const slow = inkRibbon([pt(10, 50, 0), pt(50, 50, 400), pt(90, 50, 800)]);
    const fast = inkRibbon([pt(10, 50, 0), pt(50, 50, 20), pt(90, 50, 40)]);
    expect(midWidth(slow)).toBeGreaterThan(midWidth(fast));

    const light = inkRibbon([pt(10, 50, 0, 0.2), pt(50, 50, 50, 0.2), pt(90, 50, 100, 0.2)]);
    const heavy = inkRibbon([pt(10, 50, 0, 0.9), pt(50, 50, 50, 0.9), pt(90, 50, 100, 0.9)]);
    expect(midWidth(heavy)).toBeGreaterThan(midWidth(light));
  });
});
