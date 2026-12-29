import { createHash } from 'node:crypto';
import { MAX_MEANING, MAX_NOTE } from '@brigadasos/nadeshiko-shared/studyImport';
import { isFree, type StudyCardRow } from '../cards';
import type { Db } from '../db';
import type { FilledCard } from './batches';

/** What an import does to the cards that were here: it fills in what they did not have, and brings back deleted ones. */

/** The texts of a card, or what a deck says for them. */
export type CardTexts = Pick<StudyCardRow, 'meaning' | 'note'>;

/** What an import does to a card that was here. */
export interface Filling {
  row: Pick<StudyCardRow, 'id' | 'removed_at' | 'deck_id' | 'meaning' | 'note'>;
  /** What it says from now on. */
  texts: CardTexts;
  /** It had been deleted, and comes back. */
  back: boolean;
  /** Where one that comes back goes when its deck is gone. */
  deck: number | null;
}

/** A mark of a text, to know later whether it is still the one that came in. */
const markOf = (text: string): string => createHash('md5').update(text).digest('hex').slice(0, 8);

/** Several texts in one: each thing that they say once, and while there is room for it. */
function together(texts: ReadonlyArray<string | null | undefined>, between: string, room: number): string | null {
  let [all = null, ...others] = texts.flatMap((text) => text || []);
  for (const thing of others.flatMap((text) => text.split(between))) {
    const more = `${all}${between}${thing}`;
    if (thing && !all?.split(between).includes(thing) && more.length <= room) all = more;
  }
  return all;
}

/**
 * What a card says with what the cards of its word say in a deck, which can have a word more than once, each time with
 * something else that it means. What the reader wrote on it stays, and what they took out does not come back: only what
 * it has nothing of goes on it, or what goes with the texts that this same import, by its marks, has already put there.
 */
export function textsWith(
  card: CardTexts | undefined,
  said: ReadonlyArray<Partial<CardTexts>>,
  put: readonly FilledCard[] = [],
): CardTexts {
  const textWith = (what: keyof CardTexts, at: 1 | 2, between: string, room: number) => {
    const here = card?.[what] || null;
    const marks = put.flatMap((one) => one[at] ?? []);
    const isTheirs = here ? !marks.includes(markOf(here)) : marks.length > 0;
    return isTheirs ? here : together([here, ...said.map((one) => one[what])], between, room);
  };
  return { meaning: textWith('meaning', 1, '; ', MAX_MEANING), note: textWith('note', 2, '\n', MAX_NOTE) };
}

/** Which of the texts of a card would not be the same. */
const changed = (from: CardTexts, to: CardTexts) =>
  (['meaning', 'note'] as const).filter((what) => (from[what] || null) !== to[what]);
export const countChanged = (from: CardTexts, to: CardTexts): number => changed(from, to).length;

/** What an import has already put on these cards. */
export async function putOn(db: Db, importId: string, cardIds: readonly string[]): Promise<FilledCard[]> {
  const rows: Array<{ card: FilledCard }> = await db.query(
    `SELECT f AS card FROM "StudyBatch" b, jsonb_array_elements(b.before->'cards') f
      WHERE b.id = $1 AND f->>0 = ANY($2::text[])`,
    [importId, cardIds],
  );
  return rows.map(({ card }) => card);
}

/** Fills these cards in, and writes down what that changed for whoever takes the import back. */
export async function fillCards(db: Db, importId: string, filled: readonly Filling[]): Promise<void> {
  if (filled.length === 0) return;
  await db.query(
    `UPDATE "StudyCard" c
        SET meaning = v.meaning, note = v.note,
            deck_id = CASE WHEN v.back AND ${isFree()} THEN v.deck_id ELSE c.deck_id END,
            removed_at = CASE WHEN v.back THEN NULL ELSE c.removed_at END
       FROM unnest($1::bigint[], $2::text[], $3::text[], $4::boolean[], $5::int[]) AS v(id, meaning, note, back, deck_id)
      WHERE c.id = v.id`,
    [
      filled.map(({ row }) => row.id),
      filled.map(({ texts }) => texts.meaning),
      filled.map(({ texts }) => texts.note),
      filled.map(({ back }) => back),
      filled.map(({ deck }) => deck),
    ],
  );
  const before = filled.map(({ row, texts, back }): FilledCard => {
    const other = changed(row, texts);
    const markOn = (what: keyof CardTexts) => (other.includes(what) && texts[what] ? markOf(texts[what]) : null);
    const marks = [markOn('meaning'), markOn('note')] as const;
    if (!back) return [row.id, ...marks, null];
    const was = (what: keyof CardTexts) => (other.includes(what) ? row[what] : null);
    return [row.id, ...marks, row.removed_at?.toISOString() ?? null, row.deck_id, was('meaning'), was('note')];
  });
  await db.query(
    `UPDATE "StudyBatch" SET before = jsonb_set(before, '{cards}', COALESCE(before->'cards', '[]') || $2::jsonb)
      WHERE id = $1`,
    [importId, JSON.stringify(before)],
  );
}
