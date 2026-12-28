import { START_LEVELS, type StartLevel } from '@brigadasos/nadeshiko-shared/startLevels';

export { START_LEVELS, type StartLevel };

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
