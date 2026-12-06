import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The daily grammar-combination trial: combining two or more grammar points, or ruling one out, is for patrons, and
 * every signed-in account may try one such combination a day for free. One row per account per UTC day holds the
 * combination that day's trial was spent on, so the same search -- its paging, its stats, a reload -- keeps working
 * all day while a different combination is limited. Rows are tiny and only ever read for today; nothing reads older
 * ones, so they need no cleanup to stay correct.
 */
export class GrammarComboTrial1793200000000 implements MigrationInterface {
  name = 'GrammarComboTrial1793200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "GrammarComboTrial" (
        "user_id" integer NOT NULL,
        "usage_date" date NOT NULL,
        "combo_key" text NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY ("user_id", "usage_date", "combo_key"),
        CONSTRAINT "FK_grammar_combo_trial_user" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "GrammarComboTrial"`);
  }
}
