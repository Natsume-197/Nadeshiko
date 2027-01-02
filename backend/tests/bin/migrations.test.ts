import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MigrationInterface, QueryRunner } from 'typeorm';
import { getAppPostgresConfig } from '@config/postgresConfig';
import { applyMigrations, withMigrationLock } from '../../bin/lib/migrations';
import { TestDataSource } from '../helpers/setup';

const SCHEMA = 'migrations_test';
let broken = true;

class First1700000000001 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`CREATE TABLE ${SCHEMA}.first (id int)`);
  }
  async down() {}
}
class Second1700000000002 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`CREATE TABLE ${SCHEMA}.second (id int)`);
    if (broken) await db.query(`SELECT * FROM ${SCHEMA}.nowhere`);
  }
  async down() {}
}
class IndexOutsideTransaction1700000000003 implements MigrationInterface {
  transaction = false;
  async up(db: QueryRunner) {
    await db.query(`CREATE INDEX CONCURRENTLY first_id ON ${SCHEMA}.first (id)`);
  }
  async down() {}
}

const said: string[] = [];
const apply = (migrations: Array<new () => MigrationInterface>, waitMs = 5_000) => {
  const { user, ...connection } = getAppPostgresConfig();
  return applyMigrations(
    { ...connection, username: user, schema: SCHEMA, migrations },
    { say: (message) => said.push(message), waitMs, pollMs: 20 },
  );
};
const tables = async (): Promise<string[]> => {
  const rows = await TestDataSource.query('SELECT tablename FROM pg_tables WHERE schemaname = $1 ORDER BY 1', [SCHEMA]);
  return rows.map((row: { tablename: string }) => row.tablename);
};

beforeAll(async () => {
  await TestDataSource.initialize();
});
beforeEach(async () => {
  broken = true;
  said.length = 0;
  await TestDataSource.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await TestDataSource.query(`CREATE SCHEMA ${SCHEMA}`);
});
afterAll(async () => {
  await TestDataSource.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await TestDataSource.destroy();
});

describe('applyMigrations', () => {
  it('keeps what was applied before a failure, undoes the one that failed and goes on from it the next time', async () => {
    const all = [First1700000000001, Second1700000000002, IndexOutsideTransaction1700000000003];
    await expect(apply(all)).rejects.toThrow('nowhere');
    expect(await tables()).toEqual(['first', 'migrations']);

    broken = false;
    expect(await apply(all)).toEqual(['Second1700000000002', 'IndexOutsideTransaction1700000000003']);
    expect(await tables()).toEqual(['first', 'migrations', 'second']);
    expect(await apply(all)).toEqual([]);
  });

  it('applies each one once when two runs start together', async () => {
    const all = [First1700000000001, IndexOutsideTransaction1700000000003];
    const applied = await Promise.all([apply(all), apply(all)]);
    expect(applied.flat().sort()).toEqual(['First1700000000001', 'IndexOutsideTransaction1700000000003']);
  });

  it('gives up when another run does not end', async () => {
    await withMigrationLock(TestDataSource, () =>
      expect(apply([First1700000000001], 60)).rejects.toThrow('still applying migrations'),
    );
    expect(said).toContain('Another run is applying migrations to this database. Waiting for it to end.');
    expect(await apply([First1700000000001])).toEqual(['First1700000000001']);
  });
});
