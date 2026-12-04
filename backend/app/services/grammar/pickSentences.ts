import type { GrammarLessonText } from './loadPoints';

/*
 * Which of a point's matches a lesson shows (task 57). Pure, so it is tested without a database.
 *
 * Every structure row and usage example names a `find` expression; each gets the best candidate whose sentence fits
 * it, the scarcest slots first so a rare form is not taken by a common one. The scenes take the best of the rest.
 * "Best": a sentence of a comfortable length, from a title not used yet; no sentence twice on the page.
 */

export interface Candidate {
  segmentId: number;
  publicId: string;
  mediaId: number;
  content: string;
  b: number;
  e: number;
}

export interface Picked {
  publicId: string;
  b: number;
  e: number;
}

export interface LessonPicks {
  structure: { standard: Array<Picked | null>; formal: Array<Picked | null> };
  usage: Array<Array<Picked | null>>;
  scenes: Picked[];
}

export const SCENES = 9;

/** Lower is better: 10–30 characters reads best; longer and very short lines rank lower. */
export function lengthPenalty(content: string): number {
  const length = [...content.replace(/\s+/g, '')].length;
  if (length < 6) return 30 + (6 - length) * 4;
  if (length <= 30) return Math.abs(length - 16) * 0.5;
  return 7 + (length - 30) * 1.5;
}

interface Slot {
  find: RegExp | null;
  assign: (picked: Picked | null) => void;
}

const toPicked = (c: Candidate): Picked => ({ publicId: c.publicId, b: c.b, e: c.e });

/**
 * Picks a lesson's sentences. `pinned` (public ids, in order) are offered first to every slot, then fill the scenes;
 * with `pinnedOnly` nothing else is shown.
 */
export function pickSentences(
  text: GrammarLessonText,
  candidates: Candidate[],
  options: { pinned?: string[]; pinnedOnly?: boolean } = {},
): LessonPicks {
  const pinnedOrder = new Map((options.pinned ?? []).map((id, i) => [id, i]));
  const pool = (options.pinnedOnly ? candidates.filter((c) => pinnedOrder.has(c.publicId)) : candidates)
    .slice()
    .sort((a, b) => {
      const pa = pinnedOrder.get(a.publicId) ?? Number.POSITIVE_INFINITY;
      const pb = pinnedOrder.get(b.publicId) ?? Number.POSITIVE_INFINITY;
      return pa - pb || lengthPenalty(a.content) - lengthPenalty(b.content) || a.segmentId - b.segmentId;
    });

  const picks: LessonPicks = {
    structure: {
      standard: text.structure.standard.map(() => null),
      formal: text.structure.formal.map(() => null),
    },
    usage: text.usage.map((block) => block.examples.map(() => null)),
    scenes: [],
  };
  const slots: Slot[] = [
    ...text.structure.standard.map((row, i) => ({
      find: row.find ? new RegExp(row.find, 'u') : null,
      assign: (p: Picked | null) => {
        picks.structure.standard[i] = p;
      },
    })),
    ...text.structure.formal.map((row, i) => ({
      find: row.find ? new RegExp(row.find, 'u') : null,
      assign: (p: Picked | null) => {
        picks.structure.formal[i] = p;
      },
    })),
    ...text.usage.flatMap((block, i) =>
      block.examples.map((find, j) => ({
        find: new RegExp(find, 'u'),
        assign: (p: Picked | null) => {
          const row = picks.usage[i];
          if (row) row[j] = p;
        },
      })),
    ),
  ];

  const usedSegments = new Set<number>();
  const usedMedia = new Set<number>();
  const take = (c: Candidate): Picked => {
    usedSegments.add(c.segmentId);
    usedMedia.add(c.mediaId);
    return toPicked(c);
  };
  // The best unused candidate among those given: a new title first.
  const best = (list: Candidate[]): Candidate | undefined => {
    const free = list.filter((c) => !usedSegments.has(c.segmentId));
    return free.find((c) => !usedMedia.has(c.mediaId)) ?? free[0];
  };

  // Scarcest slots first. A structure row without `find` (an abstract formula) shows no sentence.
  const fits = slots.flatMap((slot) => {
    const find = slot.find;
    return find ? [{ slot, list: pool.filter((c) => find.test(c.content)) }] : [];
  });
  fits.sort((a, b) => a.list.length - b.list.length);
  for (const { slot, list } of fits) {
    const chosen = best(list);
    slot.assign(chosen ? take(chosen) : null);
  }

  while (picks.scenes.length < SCENES) {
    const chosen = best(pool);
    if (!chosen) break;
    picks.scenes.push(take(chosen));
  }
  return picks;
}
