import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Polls (task 60): the admin asks readers a question, signed-in accounts vote once, and a poll can be limited to
 * patrons. The counters on `Poll` and `PollOption` are kept in the vote's transaction; `PollVote` is the truth.
 */
export class Polls1792800000000 implements MigrationInterface {
  name = 'Polls1792800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TYPE "Poll_audience_enum" AS ENUM ('ALL', 'PATRONS')`);
    await queryRunner.query(`
      CREATE TABLE "Poll" (
        "id" SERIAL PRIMARY KEY,
        "public_id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "question" character varying(200) NOT NULL,
        "multiple" boolean NOT NULL DEFAULT false,
        "audience" "Poll_audience_enum" NOT NULL DEFAULT 'ALL',
        "closes_at" timestamptz,
        "voter_count" integer NOT NULL DEFAULT 0,
        "created_by_user_id" integer REFERENCES "User"("id") ON DELETE SET NULL,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP DEFAULT now(),
        CONSTRAINT "UQ_poll_public_id" UNIQUE ("public_id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_poll_closes_at" ON "Poll" ("closes_at")`);

    await queryRunner.query(`
      CREATE TABLE "PollOption" (
        "id" SERIAL PRIMARY KEY,
        "public_id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "poll_id" integer NOT NULL REFERENCES "Poll"("id") ON DELETE CASCADE,
        "label" character varying(120) NOT NULL,
        "position" integer NOT NULL,
        "vote_count" integer NOT NULL DEFAULT 0,
        CONSTRAINT "UQ_poll_option_public_id" UNIQUE ("public_id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_poll_option_poll" ON "PollOption" ("poll_id", "position")`);

    await queryRunner.query(`
      CREATE TABLE "PollVote" (
        "option_id" integer NOT NULL REFERENCES "PollOption"("id") ON DELETE CASCADE,
        "user_id" integer NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
        "poll_id" integer NOT NULL REFERENCES "Poll"("id") ON DELETE CASCADE,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("option_id", "user_id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_poll_vote_poll_user" ON "PollVote" ("poll_id", "user_id")`);
    await queryRunner.query(`CREATE INDEX "IDX_poll_vote_user" ON "PollVote" ("user_id")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "PollVote"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "PollOption"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "Poll"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "Poll_audience_enum"`);
  }
}
