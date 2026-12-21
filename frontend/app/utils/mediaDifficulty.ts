export type DifficultyBand = 1 | 2 | 3;

/**
 * The easy / intermediate / hard band shown on a title's card and in its page meta. The 0-10 score wins; titles
 * scored before it existed fall back to the average word-frequency rank.
 */
export function mediaDifficultyBand(media: {
  difficultyScore?: number | null;
  avgDifficulty?: number | null;
}): DifficultyBand | undefined {
  const score = media.difficultyScore;
  if (score != null) {
    if (score < 4.5) return 1;
    if (score >= 6.8) return 3;
    return 2;
  }
  const rank = media.avgDifficulty;
  if (rank == null) return undefined;
  if (rank < 3000) return 1;
  if (rank >= 3085) return 3;
  return 2;
}
