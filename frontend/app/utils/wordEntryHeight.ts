type EstimatedSense = {
  partsOfSpeech: unknown[];
  tags: unknown[];
  glosses: { text?: string; structuredContent?: unknown }[];
  notes: unknown[];
  seeAlso?: unknown[];
  antonyms?: unknown[];
  examples?: unknown[];
};

export type EstimatedEntry = {
  groups: { senses: EstimatedSense[]; canExpand: boolean }[];
  hasReference: boolean;
  kanjiCount: number;
};

/** The tallest entry the desktop layout shows whole, in px: `--whole-cap` in SearchWordEntry.vue. */
const WHOLE_CAP = 268;

/** Characters of a definition that fit on one line of the desktop column. */
const LINE_LENGTH = 120;

function senseHeight(sense: EstimatedSense): number {
  let height = 13;
  if (sense.partsOfSpeech.length + sense.tags.length > 0) height += 28;
  for (const gloss of sense.glosses) {
    // Structured entries are clamped to 9.5rem.
    if (gloss.structuredContent !== undefined) return height + 152;
    height += 24 * Math.max(1, Math.ceil((gloss.text?.length ?? 0) / LINE_LENGTH));
  }
  height += 20 * sense.notes.length;
  if (sense.seeAlso?.length) height += 20;
  if (sense.antonyms?.length) height += 20;
  if (sense.examples?.length) height += 51;
  return height;
}

/**
 * Whether an entry is likely too tall to show whole on a desktop. The server cannot measure it, and guessing lets it
 * send most entries at the height they end up with, so the sentences below do not move when the page hydrates.
 */
export function isLikelyTallEntry({ groups, hasReference, kanjiCount }: EstimatedEntry): boolean {
  let main = hasReference ? 70 : 0;
  for (const group of groups) {
    if (groups.length > 1) main += 36;
    if (group.canExpand) main += 36;
    for (const sense of group.senses) main += senseHeight(sense);
  }
  // From four kanji on, the links share a line with their label.
  const aside = (kanjiCount >= 4 ? 78 : 108) + 46 * kanjiCount;
  return Math.max(main, aside) > WHOLE_CAP;
}
