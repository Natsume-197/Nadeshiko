import type { MigrationInterface, QueryRunner } from 'typeorm';

export class MonthlyRequestBoosts1794800000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    // Preserve every existing boost. Derive the calendar month from the original timestamp,
    // including when a moderator transfers boosts from a duplicate request.
    await db.query(`
      ALTER TABLE "ContentRequestBoost"
        DROP CONSTRAINT "ContentRequestBoost_pkey",
        ADD PRIMARY KEY ("request_id", "user_id", "created_at")
    `);
    await db.query(`
      CREATE UNIQUE INDEX "UQ_content_request_boost_utc_month"
        ON "ContentRequestBoost" ("request_id", "user_id", date_trunc('month', "created_at" AT TIME ZONE 'UTC'))
    `);
  }

  async down(db: QueryRunner) {
    // Refuse a lossy rollback if any account has already boosted a request across months.
    await db.query(`
      ALTER TABLE "ContentRequestBoost"
        DROP CONSTRAINT "ContentRequestBoost_pkey",
        ADD PRIMARY KEY ("request_id", "user_id")
    `);
    await db.query('DROP INDEX "UQ_content_request_boost_utc_month"');
  }
}
