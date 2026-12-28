import type { Db } from '@app/services/study/db';

/** Answers given here to cards that go there. Inside the change that writes them down. */
export async function noteOwnAnswers(
  db: Db,
  userId: number,
  answers: ReadonlyArray<{ clientId: string; cardId: string; rating: number }>,
): Promise<void> {
  const given = answers.filter(({ rating }) => rating > 0);
  if (given.length === 0) return;
  await db.query(
    `UPDATE "AnkiOwnCard" o SET waiting = o.waiting || v.ids
       FROM (SELECT card_id, array_agg(id) AS ids FROM unnest($2::bigint[], $3::uuid[]) AS a(card_id, id) GROUP BY card_id) v
      WHERE o.card_id = v.card_id AND o.user_id = $1`,
    [userId, given.map(({ cardId }) => cardId), given.map(({ clientId }) => clientId)],
  );
}
