import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Grammar lessons (task 57). The points themselves live in the repo as YAML (`app/services/grammar/points/`) and are
 * imported here by `npm run grammar:import`; `npm run grammar:tag` runs each point's rule over the served sentences
 * and stores where it matched.
 * - `grammar.unit`: a level's units, in study order.
 * - `grammar.point`: one row per point, its rule and its lesson text (English for now) as JSON. `rule_hash` is the
 *   imported rule's hash and `tagged_hash` the one `grammar:tag` last ran, so only changed points are re-tagged.
 * - `grammar.segment_match`: one row per match, with its character span in the sentence.
 */
export class Grammar1792800000000 implements MigrationInterface {
  name = 'Grammar1792800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE SCHEMA IF NOT EXISTS grammar`);
    await queryRunner.query(`
      CREATE TABLE grammar.unit (
        level smallint NOT NULL CHECK (level BETWEEN 1 AND 5),
        number smallint NOT NULL,
        title text NOT NULL,
        PRIMARY KEY (level, number)
      )`);
    await queryRunner.query(`
      CREATE TABLE grammar.point (
        slug text PRIMARY KEY,
        level smallint NOT NULL CHECK (level BETWEEN 1 AND 5),
        unit smallint NOT NULL,
        ord smallint NOT NULL,
        pattern text NOT NULL,
        lesson boolean NOT NULL DEFAULT true,
        search boolean NOT NULL DEFAULT true,
        search_as text,
        examples text NOT NULL DEFAULT 'auto' CHECK (examples IN ('auto', 'pinned')),
        pinned text[] NOT NULL DEFAULT '{}',
        hidden text[] NOT NULL DEFAULT '{}',
        text jsonb,
        rule jsonb NOT NULL,
        rule_hash text NOT NULL,
        tagged_hash text,
        tagged_at timestamptz,
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    await queryRunner.query(`CREATE INDEX grammar_point_level_idx ON grammar.point (level, unit, ord)`);
    await queryRunner.query(`
      CREATE TABLE grammar.segment_match (
        point text NOT NULL REFERENCES grammar.point (slug) ON DELETE CASCADE,
        segment_id integer NOT NULL REFERENCES "Segment" (id) ON DELETE CASCADE,
        b smallint NOT NULL,
        e smallint NOT NULL,
        PRIMARY KEY (point, segment_id, b)
      )`);
    // "Which points does this sentence use": the word card's grammar chips and re-tagging one sentence.
    await queryRunner.query(`CREATE INDEX grammar_segment_match_segment_idx ON grammar.segment_match (segment_id)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS grammar.segment_match`);
    await queryRunner.query(`DROP TABLE IF EXISTS grammar.point`);
    await queryRunner.query(`DROP TABLE IF EXISTS grammar.unit`);
    await queryRunner.query(`DROP SCHEMA IF EXISTS grammar`);
  }
}
