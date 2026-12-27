/** What a reader who has never studied here says they know, and what it marks in their vocabulary. */

export type StartLevel = 'n5' | 'n4' | 'n3' | 'n2';

interface Level {
  id: StartLevel;
  name: string;
  /** The most common words they know, as in the vocabulary tool. */
  rank: number;
  /** The JLPT lists they are past. */
  lists: string[];
}

export const START_LEVELS: readonly Level[] = [
  { id: 'n5', name: 'N5', rank: 800, lists: ['jlpt-n5'] },
  { id: 'n4', name: 'N4', rank: 1_500, lists: ['jlpt-n5', 'jlpt-n4'] },
  { id: 'n3', name: 'N3', rank: 3_500, lists: ['jlpt-n5', 'jlpt-n4', 'jlpt-n3'] },
  { id: 'n2', name: 'N2+', rank: 6_000, lists: ['jlpt-n5', 'jlpt-n4', 'jlpt-n3', 'jlpt-n2'] },
];

const VOCABULARY_API = '/v1/user/vocabulary';

/** Marks as known what somebody of that level knows. They can change it later in the vocabulary tool. */
export async function markLevel(id: StartLevel): Promise<void> {
  const level = START_LEVELS.find((one) => one.id === id);
  if (!level) return;
  await $fetch(`${VOCABULARY_API}/bootstrap`, { method: 'PATCH', body: { rank: level.rank } });
  const { wordSets } = await $fetch<{ wordSets: Array<{ id: number; slug: string }> }>(`${VOCABULARY_API}/word-sets`);
  // One at a time: each of them changes the same vocabulary.
  for (const { id: set, slug } of wordSets) {
    if (!level.lists.includes(slug)) continue;
    await $fetch(`${VOCABULARY_API}/word-sets/${set}`, { method: 'PUT', body: { state: 'known' } });
  }
}
