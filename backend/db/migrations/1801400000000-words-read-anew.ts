import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The parser now reads 私 as わたし instead of わたくし, and the 何 of 何してる as なに instead of なん: other entries of the
 * dictionary. The words of a reader who knows only the old one are merged once more, which has the new one as known too
 * (`mergeVocabularyProfile`).
 */
export class WordsReadAnew1801400000000 implements MigrationInterface {
  name = 'WordsReadAnew1801400000000';

  public async up(db: QueryRunner): Promise<void> {
    await db.query(`
      UPDATE "UserVocabulary" SET "covered_ids" = NULL
       WHERE (2842390 = ANY("known_ids") AND NOT 1311110 = ANY("known_ids"))
          OR (2846738 = ANY("known_ids") AND NOT 1577100 = ANY("known_ids"))
    `);
  }

  public async down(): Promise<void> {}
}
