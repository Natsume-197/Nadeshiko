import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * What admins did to accounts and the queues they triage (task 50): role, quota, bans, sessions, deletions, Patreon
 * unlinks and feedback. `target_user_id` has no foreign key on purpose: a deleted account's history must survive it,
 * so the label it had is kept alongside.
 */
export class AdminAuditLog1792700000000 implements MigrationInterface {
  name = 'AdminAuditLog1792700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "AdminAuditLog" (
        "id" SERIAL PRIMARY KEY,
        "actor_id" integer REFERENCES "User"("id") ON DELETE SET NULL,
        "action" character varying(48) NOT NULL,
        "target_user_id" integer,
        "target_label" character varying(320),
        "details" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_admin_audit_created" ON "AdminAuditLog" ("created_at" DESC)`);
    await queryRunner.query(
      `CREATE INDEX "IDX_admin_audit_target" ON "AdminAuditLog" ("target_user_id", "created_at" DESC) WHERE "target_user_id" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "AdminAuditLog"`);
  }
}
