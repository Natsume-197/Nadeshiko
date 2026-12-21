const ideograph = /\p{Unified_Ideograph}/u;

export function countTitleKanji(episodes: readonly { text: string }[]): number {
  const seen = new Set<string>();
  for (const episode of episodes) {
    for (const character of episode.text) {
      if (ideograph.test(character)) seen.add(character);
    }
  }
  return seen.size;
}
