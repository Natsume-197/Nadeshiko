export function uniqueCoverage(stats?: {
  uniqueWordPct?: number;
  uniqueWordCount?: number;
  uniqueKnownCount?: number;
}) {
  if (stats?.uniqueWordPct !== undefined) return stats.uniqueWordPct;
  if (stats?.uniqueWordCount && stats.uniqueKnownCount !== undefined) {
    return Number(((100 * stats.uniqueKnownCount) / stats.uniqueWordCount).toFixed(1));
  }
  return undefined;
}
