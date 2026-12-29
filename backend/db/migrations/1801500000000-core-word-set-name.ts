import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The first list of 1,500 words is only the most frequent ones, but it had the name of a deck that somebody else made.
 * It is called like the longer ones of its kind now. Its words stay as they are, for the decks that learn from it.
 */
export class CoreWordSetName1801500000000 implements MigrationInterface {
  name = 'CoreWordSetName1801500000000';

  public async up(db: QueryRunner): Promise<void> {
    await db.query(`
      UPDATE "WordSet" SET "name" = 'Core 1.5k', "description" = 'The 1,500 most frequent words in Nadeshiko.'
       WHERE "slug" = 'kaishi-1500'
    `);
  }

  public async down(): Promise<void> {}
}
