import { parseStudyCardKey } from '@brigadasos/nadeshiko-shared/study';
import {
  type ImportedCard,
  type ImportedFile,
  type ImportedScene,
  OWN_FILES,
} from '@brigadasos/nadeshiko-shared/studyImport';
import { namesOfOurs } from '@app/services/anki/deck/files';
import type { Db } from '../db';
import { KEY_OF_OWN } from './looks';

/** What the cards of an import have of their own, on its way to the ones here. */

/** What one card brings. With a scene of ours, it stands for the sentence, its picture and its sound. */
export interface ComingScene extends ImportedScene {
  segmentId: number | null;
}

interface Plan {
  key: string;
  /** The card here, when there is one already. */
  row: { id: string } | undefined;
  cards: readonly ImportedCard[];
  /** What the card has is of a deck that is gone: it leaves its place to what this one brings, unless it is the same. */
  isOver: boolean;
}

const filesOf = (scene: ImportedScene): ImportedFile[] =>
  OWN_FILES.flatMap((file) => (scene[file] ? [scene[file]] : []));

/** A sentence with its files, to know whether two are the same. */
const markOf = ({ sentence, translation }: Pick<ImportedScene, 'sentence' | 'translation'>, files: ImportedFile[]) =>
  JSON.stringify([sentence ?? null, translation ?? null, files]);

/** Of these cards, the ones that have something else of their own than what is brought for them. */
async function cardsWithOthers(
  db: Db,
  bringing: ReadonlyArray<{ id: string; scene: ImportedScene }>,
): Promise<Set<string>> {
  if (bringing.length === 0) return new Set();
  const rows: Array<Pick<ImportedScene, 'sentence' | 'translation'> & { id: string; files: ImportedFile[] }> =
    await db.query(
      `SELECT card_id AS id, sentence, translation,
              (SELECT COALESCE(jsonb_agg(jsonb_build_array(f.name, f.size) ORDER BY f.file), '[]')
                 FROM "StudyOwnFile" f WHERE f.card_id = o.card_id) AS files
         FROM "StudyOwnScene" o WHERE card_id = ANY($1::bigint[])`,
      [bringing.map(({ id }) => id)],
    );
  const here = new Map(rows.map(({ id, files, ...scene }) => [id, markOf(scene, files)]));
  return new Set(bringing.flatMap(({ id, scene }) => (here.get(id) === markOf(scene, filesOf(scene)) ? [] : id)));
}

/** Of these scenes, the ones whose card does not have one of its own. One whose files never came gives its place to these,
 * unless it is of the import `but`. A card that is not here yet has no number. */
export async function lackingScenes<Of extends { cardId: string | undefined; scene: ImportedScene }>(
  db: Db,
  bringing: readonly Of[],
  but: number | null = null,
): Promise<Array<Omit<Of, 'scene'> & { scene: ComingScene }>> {
  if (bringing.length === 0) return [];
  const kept: Array<{ id: string }> = await db.query(
    `SELECT card_id AS id FROM "StudyOwnScene" o WHERE card_id = ANY($1::bigint[]) AND (
       segment_id IS NOT NULL OR batch_id = $2
         OR EXISTS (SELECT 1 FROM "StudyOwnFile" f WHERE f.card_id = o.card_id AND ${KEY_OF_OWN} IS NOT NULL))`,
    [bringing.flatMap(({ cardId }) => cardId ?? []), but],
  );
  const has = new Set(kept.map(({ id }) => id));
  const lacking = bringing.filter(({ cardId }) => !has.has(cardId ?? ''));
  const ours = await namesOfOurs(
    db,
    lacking.flatMap(({ scene }) => [scene.picture, scene.sound].flatMap((file) => file?.[0] ?? [])),
  );
  return lacking.map(({ scene, ...of }) => {
    const segmentId = ours.get(scene.picture?.[0] ?? '') ?? ours.get(scene.sound?.[0] ?? '') ?? null;
    return { ...of, scene: segmentId === null ? { ...scene, segmentId } : { wordSound: scene.wordSound, segmentId } };
  });
}

/** What each of these words brings that its card here does not have, by key. */
export async function comingScenes(db: Db, plans: readonly Plan[]): Promise<Map<string, ComingScene>> {
  const bringing = plans.flatMap(({ key, row, cards, isOver }) => {
    const scene = cards.map(({ own }) => own).find((own) => own && filesOf(own).length > 0);
    return scene && parseStudyCardKey(key)?.kind === 'reading' ? [{ key, cardId: row?.id, scene, isOver }] : [];
  });
  const others = await cardsWithOthers(
    db,
    bringing.flatMap(({ cardId, scene, isOver }) => (cardId && isOver ? { id: cardId, scene } : [])),
  );
  const lacking = await lackingScenes(
    db,
    bringing.map((one) => (others.has(one.cardId ?? '') ? { ...one, cardId: undefined } : one)),
  );
  return new Map(lacking.map(({ key, scene }) => [key, scene]));
}

/** What there is to tell the reader about these before they say yes. */
export function countComing(scenes: Iterable<ComingScene>): { pictures: number; sounds: number; bytes: number } {
  const counts = { pictures: 0, sounds: 0, bytes: 0 };
  for (const scene of scenes) {
    const isOurs = scene.segmentId !== null;
    counts.pictures += Number(isOurs || scene.picture !== undefined);
    counts.sounds += Number(isOurs || scene.sound !== undefined) + Number(scene.wordSound !== undefined);
    counts.bytes += filesOf(scene).reduce((sum, [, size]) => sum + size, 0);
  }
  return counts;
}

/** Writes them down. Their files come later, from the reader's device. */
export async function bringScenes(
  db: Db,
  { user_id, id }: { user_id: number; id: string },
  coming: ReadonlyArray<{ cardId: string; scene: ComingScene }>,
): Promise<void> {
  if (coming.length === 0) return;
  const cardIds = coming.map(({ cardId }) => cardId);
  await db.query('DELETE FROM "StudyOwnScene" WHERE card_id = ANY($1::bigint[])', [cardIds]);
  // A card that always shows a scene the reader chose goes on showing it.
  await db.query(
    `INSERT INTO "StudyOwnScene" (card_id, batch_id, shown, segment_id, sentence, marked, translation)
     SELECT c.id, $1, NOT c.pinned, v.segment_id, v.sentence, 
            CASE WHEN v.marked_from IS NOT NULL THEN ARRAY[v.marked_from, v.marked_to] END, v.translation
       FROM unnest($2::bigint[], $3::int[], $4::text[], $5::int[], $6::int[], $7::text[])
              AS v(card_id, segment_id, sentence, marked_from, marked_to, translation)
       JOIN "StudyCard" c ON c.id = v.card_id`,
    [
      id,
      cardIds,
      coming.map(({ scene }) => scene.segmentId),
      coming.map(({ scene }) => scene.sentence ?? null),
      coming.map(({ scene }) => scene.marked?.[0] ?? null),
      coming.map(({ scene }) => scene.marked?.[1] ?? null),
      coming.map(({ scene }) => scene.translation ?? null),
    ],
  );
  const files = coming.flatMap(({ cardId, scene }) =>
    OWN_FILES.flatMap((file, place) =>
      scene[file] ? [{ cardId, place, name: scene[file][0], size: scene[file][1] }] : [],
    ),
  );
  await db.query(
    `INSERT INTO "StudyOwnFile" (card_id, file, user_id, name, size)
     SELECT v.card_id, v.file, $1, v.name, v.size
       FROM unnest($2::bigint[], $3::smallint[], $4::text[], $5::int[]) AS v(card_id, file, name, size)`,
    [
      user_id,
      files.map(({ cardId }) => cardId),
      files.map(({ place }) => place),
      files.map(({ name }) => name),
      files.map(({ size }) => size),
    ],
  );
}
