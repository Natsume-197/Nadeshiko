import type { DataSource } from 'typeorm';

/**
 * Changes with every dictionary import and every recount of the corpus frequencies (which also mines the
 * collocations). The copies of JMdict kept in memory compare it before reading the dictionary again.
 */
export async function dictionaryVersion(dataSource: DataSource): Promise<string> {
  const rows: Array<{ version: string }> = await dataSource.query(
    `SELECT concat_ws(':',
              (SELECT max(imported_at) FROM dict.source),
              (SELECT count(*) FROM dict.frequency),
              (SELECT sum(count) FROM dict.frequency)) AS version`,
  );
  return rows[0]?.version ?? '';
}
