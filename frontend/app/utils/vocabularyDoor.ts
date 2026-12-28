/** The ways into My vocabulary that are counted, since it left the Tools menu: the profile menu, the notice where it
 * was, Review's Browse page, the level filter of the search and the end of an import into Review. */
export const VOCABULARY_DOORS = ['profile', 'notice', 'browse', 'search', 'import'] as const;
export type VocabularyDoor = (typeof VOCABULARY_DOORS)[number];

/** The address of My vocabulary through one of its doors, with whatever else the page is asked for. */
export function vocabularyPath(via: VocabularyDoor, query: Record<string, string> = {}): string {
  return `/tools/vocabulary?${new URLSearchParams({ ...query, via })}`;
}

/** The door that an address of My vocabulary names. Any other way in is a link or the address itself. */
export function vocabularyDoorOf(via: unknown, cameFromThisSite: boolean): VocabularyDoor | 'link' | 'direct' {
  const door = VOCABULARY_DOORS.find((name) => name === via);
  return door ?? (cameFromThisSite ? 'link' : 'direct');
}
