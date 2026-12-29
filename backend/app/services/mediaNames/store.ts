import type { DataSource, EntityManager } from 'typeorm';
import type { TitleName, TitleNames } from './apply';
import type { FoundName } from './deduce';
import { readingKey } from './spelling';

type Database = Pick<DataSource | EntityManager, 'query'>;

interface NameRow {
  media_id: number;
  surface: string;
  reading: string;
  source: string;
  key: string;
  meanings: string[];
  also: string[];
}

const NO_NAMES: TitleNames = new Map();

/** The names to apply to the sentences of each title. */
export async function loadTitleNames(db: Database, mediaIds: Iterable<number>): Promise<(id: number) => TitleNames> {
  const rows: NameRow[] = await db.query(
    `SELECT media_id, surface, reading, source, key, meanings, also FROM "MediaName"
      WHERE media_id = ANY($1::int[]) AND status = 'active'`,
    [[...new Set(mediaIds)]],
  );
  const titles = new Map<number, Map<string, TitleName>>();
  for (const row of rows) {
    const names = titles.get(row.media_id) ?? new Map<string, TitleName>();
    names.set(row.surface, {
      surface: row.surface,
      reading: row.reading,
      key: row.key,
      meanings: row.meanings,
      also: row.also,
      manual: row.source === 'manual',
    });
    titles.set(row.media_id, names);
  }
  return (id) => titles.get(id) ?? NO_NAMES;
}

/** Replace what was found before. What somebody set or rejected stays, and wins over what is found. */
export async function saveFoundNames(db: Database, mediaId: number, names: readonly FoundName[]): Promise<void> {
  await db.query(`DELETE FROM "MediaName" WHERE media_id = $1 AND source <> 'manual'`, [mediaId]);
  if (names.length === 0) return;
  await db.query(
    `INSERT INTO "MediaName"
       (media_id, surface, reading, status, source, reason, key, meanings, also, sentences, supported,
        wrong)
     SELECT $1, surface, reading, CASE WHEN review IS NULL THEN 'active' ELSE 'review' END, source, review, key,
            ARRAY(SELECT jsonb_array_elements_text(meanings)), ARRAY(SELECT jsonb_array_elements_text(also)),
            sentences, supported, wrong
       FROM jsonb_to_recordset($2::jsonb) AS t(surface text, reading text, review text, source text, key text,
                                               meanings jsonb, also jsonb, sentences int, supported int, wrong int)
     ON CONFLICT (media_id, surface) DO NOTHING`,
    [mediaId, JSON.stringify(names)],
  );
}

/** Correct a name by hand, or reject it (`reading` null) so it is left as the parser has it. */
export async function setNameByHand(
  db: Database,
  mediaId: number,
  surface: string,
  reading: string | null,
): Promise<void> {
  await db.query(
    `INSERT INTO "MediaName" (media_id, surface, reading, status, source, key)
     VALUES ($1, $2, $3, $4, 'manual', $5)
     ON CONFLICT (media_id, surface) DO UPDATE
       SET reading = excluded.reading, status = excluded.status, source = 'manual', key = excluded.key,
           reason = NULL, meanings = '{}', also = '{}', updated_at = now()`,
    [mediaId, surface, reading ?? '', reading === null ? 'rejected' : 'active', reading ? readingKey(reading) : ''],
  );
}

/** Drop a correction made by hand: the next refresh decides again. */
export async function forgetNameByHand(db: Database, mediaId: number, surface: string): Promise<void> {
  await db.query(`DELETE FROM "MediaName" WHERE media_id = $1 AND surface = $2 AND source = 'manual'`, [
    mediaId,
    surface,
  ]);
}
