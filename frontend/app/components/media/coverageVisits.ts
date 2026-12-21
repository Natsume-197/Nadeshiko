export interface CoverageVisit {
  day: string;
  pct: number;
}

// One snapshot per local day. Never infer a historical vocabulary from today's word states.
export function recordVisit(key: string, pct: number | undefined, now = new Date()): CoverageVisit[] {
  if (!key || pct == null || !Number.isFinite(pct) || pct < 0 || pct > 100) return [];
  const day = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const name = `nd-coverage-visits:${key}`;
  let visits: CoverageVisit[] = [];
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(name) ?? '[]');
    if (Array.isArray(saved))
      visits = saved
        .filter(
          (v) =>
            typeof v?.day === 'string' &&
            /^\d{4}-\d{2}-\d{2}$/.test(v.day) &&
            v.day < day &&
            Number.isFinite(v.pct) &&
            v.pct >= 0 &&
            v.pct <= 100,
        )
        .slice(-364);
  } catch {
    /* storage unavailable */
  }
  visits.push({ day, pct });
  try {
    localStorage.setItem(name, JSON.stringify(visits));
  } catch {
    /* keep this visit in memory */
  }
  return visits;
}
