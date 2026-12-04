import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Grammar reads at full corpus size (task 57). Counting each point's sentences and sorting its matches by sentence
 * length live took 10-16 s on staging's 3.6 M matches, so `grammar:tag` now stores both:
 * - `grammar.point.sentences`: how many served sentences the point matched.
 * - `grammar.segment_match.len`: the sentence's length, indexed with the point so a lesson reads its shortest
 *   candidates in order and stops.
 * Every point is marked untagged, so the next `grammar:tag` fills both.
 */
export class GrammarSentenceLength1793000000000 implements MigrationInterface {
  name = 'GrammarSentenceLength1793000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE grammar.point ADD COLUMN sentences integer NOT NULL DEFAULT 0`);
    await queryRunner.query(`ALTER TABLE grammar.segment_match ADD COLUMN len smallint NOT NULL DEFAULT 0`);
    await queryRunner.query(
      `CREATE INDEX grammar_segment_match_point_len_idx ON grammar.segment_match (point, len, segment_id)`,
    );
    await queryRunner.query(`UPDATE grammar.point SET tagged_hash = NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS grammar.grammar_segment_match_point_len_idx`);
    await queryRunner.query(`ALTER TABLE grammar.segment_match DROP COLUMN IF EXISTS len`);
    await queryRunner.query(`ALTER TABLE grammar.point DROP COLUMN IF EXISTS sentences`);
  }
}
