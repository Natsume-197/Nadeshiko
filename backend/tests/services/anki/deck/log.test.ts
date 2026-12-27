import { beforeEach, describe, expect, it } from 'vitest';
import type { AnkiLogRow } from '@brigadasos/nadeshiko-shared/ankiDeck';
import type { User } from '@app/models';
import {
  endOfLog,
  latestInAnki,
  logOfCard,
  logOfDeck,
  PART_MS,
  planLog,
  saveLogPart,
} from '@app/services/anki/deck/log';
import { seedCoreFixtures } from '../../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../../helpers/setup';
import { type AnswerInAnki, seedAnkiDeck, seedAnkiLog } from '../../../helpers/studyFixtures';

setupTestSuite();

let reader: User;
let other: User;
let deck: number;

const markOf = (n: number) => String(n).padStart(40, '0');
const plan = (parts: Array<[part: number, mark: string, answers: number]>) =>
  planLog(TestDataSource, reader.id, { deck, parts });
const save = (part: number, answers: AnkiLogRow[], mark = markOf(part)) =>
  saveLogPart(TestDataSource, reader.id, { deck, part, mark, answers });
const seed = (...answers: AnswerInAnki[]) => seedAnkiLog(reader.id, deck, answers);
const kept = async () =>
  (await TestDataSource.query(`SELECT part FROM "AnkiLog" WHERE deck_id = $1 ORDER BY part`, [deck])).map(
    (row: { part: number }) => row.part,
  );
/** An answer in the middle of a part. */
const row = (part: number, n = 0): AnkiLogRow => [part * PART_MS + 1_000 + n, 1, 3, 5, 2, 2_500, 3_000, 1];

beforeEach(async () => {
  ({ regular: reader, david: other } = (await seedCoreFixtures()).users);
  deck = await seedAnkiDeck(
    reader.id,
    ['一', '二', '三'].map((word) => ({ word, state: 2, days: 5 })),
  );
});

describe('the parts of a history', () => {
  it('come once, and again only when they change', async () => {
    const [old, last] = [687, 688];
    const parts: Parameters<typeof plan>[0] = [
      [last, markOf(last), 2],
      [old, markOf(old), 1],
    ];
    expect(await plan(parts)).toEqual({ parts: [last, old] });
    await save(last, [row(last), row(last, 1)]);
    expect(await plan(parts)).toEqual({ parts: [old] });
    await save(old, [row(old)]);
    expect(await plan(parts)).toEqual({ parts: [] });

    expect(await plan([[last, markOf(9), 3], parts[1]!])).toEqual({ parts: [last] });
    // What was here stays until the new one comes.
    expect(await logOfCard(TestDataSource, deck, 1)).toHaveLength(3);
    await save(last, [row(last), row(last, 1), row(last, 2)], markOf(9));
    expect(await logOfCard(TestDataSource, deck, 1)).toHaveLength(4);
  });

  it('go when Anki has them no more', async () => {
    await save(687, [row(687)]);
    await save(688, [row(688)]);
    await plan([[688, markOf(688), 1]]);
    expect(await kept()).toEqual([688]);
    await plan([]);
    expect(await kept()).toEqual([]);
  });

  it('of one that is too long, the last ones are here', async () => {
    const parts = Array.from({ length: 25 }, (_, i): [number, string, number] => [i, markOf(i), 100_000]);
    expect((await plan(parts)).parts).toEqual(Array.from({ length: 20 }, (_, i) => 24 - i));

    await save(24, [row(24)]);
    await TestDataSource.query(`UPDATE "AnkiLog" SET answers = 2000000 WHERE deck_id = $1`, [deck]);
    await expect(save(23, [row(23)])).rejects.toThrow('too long');
    await save(24, [row(24), row(24, 1)]);
    expect(await kept()).toEqual([24]);
  });

  it('are only for the decks of their reader, and go with them', async () => {
    const theirs = await seedAnkiDeck(other.id, []);
    await expect(planLog(TestDataSource, reader.id, { deck: theirs, parts: [] })).rejects.toThrow('removed');
    const sent = { deck: theirs, part: 688, mark: markOf(1), answers: [row(688)] };
    await expect(saveLogPart(TestDataSource, reader.id, sent)).rejects.toThrow('removed');

    await save(688, [row(688)]);
    await TestDataSource.query(`DELETE FROM "AnkiDeck" WHERE id = $1`, [deck]);
    expect(await TestDataSource.query(`SELECT 1 FROM "AnkiLog"`)).toEqual([]);
  });
});

describe('the answers', () => {
  const start = 688 * PART_MS;

  it('are here as they were there, of a card or of all of them', async () => {
    await seed(
      { at: start - 5, card: 2, ease: 1, interval: -600, last: 30, type: 1, factor: 2_100 },
      { at: start + 9_000, card: 1, ease: 0, interval: 30, last: 4, type: 4, factor: 0 },
      { at: start + 5, card: 2, ease: 4, interval: 12, last: -600, type: 2 },
    );
    const failed = { at: start - 5, card: 2, ease: 1, interval: -600, lastInterval: 30, factor: 1, ms: 3_000, kind: 1 };
    const learned = {
      at: start + 5,
      card: 2,
      ease: 4,
      interval: 12,
      lastInterval: -600,
      factor: 1,
      ms: 3_000,
      kind: 2,
    };
    const moved = { at: start + 9_000, card: 1, ease: 0, interval: 30, lastInterval: 4, factor: 0, ms: 3_000, kind: 4 };
    expect(await logOfCard(TestDataSource, deck, 2)).toEqual([failed, learned]);
    expect(await logOfCard(TestDataSource, deck, 9)).toEqual([]);
    const parts = [];
    for await (const part of logOfDeck(TestDataSource, deck)) parts.push(part);
    expect(parts).toEqual([[failed], [learned, moved]]);
    expect(await endOfLog(TestDataSource, deck, 2)).toEqual([moved, learned]);
    expect(await endOfLog(TestDataSource, deck, 9)).toEqual([moved, learned, failed]);
  });

  it('come from the newest on, whichever part and deck they are in', async () => {
    const second = await seedAnkiDeck(reader.id, [{ word: '四', state: 2 }], { first: 50 });
    // More parts than are read at a time, and more answers than are looked up at a time.
    const old = Array.from({ length: 9 }, (_, i) => ({ at: start - i * PART_MS + 100, card: 1 }));
    const many = Array.from({ length: 1_200 }, (_, i) => ({ at: start + 10_000 + i, card: i < 3 ? 2 : 77 }));
    await seed(...old, ...many);
    await seedAnkiLog(reader.id, second, [{ at: start + 10_001, card: 50, ease: 9 }]);

    const latest = async (limit: number, before = { at: Number.POSITIVE_INFINITY, deck: 0 }) =>
      (await latestInAnki(TestDataSource, reader.id, [deck, second], { before, limit })).map((one) => [
        one.at - start,
        one.word,
        one.rating,
      ]);
    // A card that has left the deck is not shown.
    const first = [
      [10_002, '二', 3],
      [10_001, '四', 4],
      [10_001, '二', 3],
      [10_000, '二', 3],
      [100, '一', 3],
    ];
    expect(await latest(5)).toEqual(first);
    expect(await latest(2)).toEqual(first.slice(0, 2));
    expect(await latest(3, { at: start + 10_001, deck: second })).toEqual(first.slice(2));
    expect(await latest(9, { at: start - 6 * PART_MS + 101, deck: 0 })).toEqual(
      [6, 7, 8].map((n) => [100 - n * PART_MS, '一', 3]),
    );
    expect(await latestInAnki(TestDataSource, reader.id, [], { before: { at: start, deck: 0 }, limit: 5 })).toEqual([]);
  });
});
