import { beforeEach, describe, expect, it } from 'vitest';
import type { User } from '@app/models/User';
import { loadWordHistory, noteKnownWords } from '@app/services/vocabulary/history';
import { seedCoreFixtures } from '../../fixtures/core';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';

setupTestSuite();

let reader: User;
const known = async () => (await loadWordHistory(TestDataSource, reader.id)).map(([, words]) => words);
const knewBefore = (days: number, words: number) =>
  TestDataSource.query(`INSERT INTO "UserWordHistory" VALUES ($1, now() - $2 * interval '1 day', $3)`, [
    reader.id,
    days,
    words,
  ]);

beforeEach(async () => {
  reader = (await seedCoreFixtures()).users.regular;
  await TestDataSource.query('DELETE FROM "UserWordHistory"');
});

describe('how many words a reader has known', () => {
  it('has a point when it changes, one for each quarter of an hour', async () => {
    await knewBefore(1, 5);
    for (const words of [5, 8, 8, 9]) await noteKnownWords(TestDataSource, reader.id, words, false);
    expect(await known()).toEqual([5, 9]);
    const [, [at]] = (await loadWordHistory(TestDataSource, reader.id)) as [unknown, [number]];
    expect(at % 900).toBe(0);
  });

  it('keeps the week and the last point before it', async () => {
    for (const [days, words] of [
      [30, 1],
      [12, 2],
      [6, 3],
    ] as const)
      await knewBefore(days, words);
    await noteKnownWords(TestDataSource, reader.id, 4, false);
    expect(await known()).toEqual([2, 3, 4]);
  });

  it('does not count as learned what they have set up', async () => {
    await knewBefore(3, 5);
    await knewBefore(1, 8);
    await noteKnownWords(TestDataSource, reader.id, 5008, true);
    expect(await known()).toEqual([5005, 5008]);
    await noteKnownWords(TestDataSource, reader.id, 2, true);
    expect(await known()).toEqual([0, 2]);
  });
});
