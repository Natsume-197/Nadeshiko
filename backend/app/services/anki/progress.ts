import type { DataSource } from 'typeorm';
import {
  type AddonProgress,
  type AddonTitle,
  type AddonTitles,
  PROGRESS_FROM,
  type ProgressFrom,
} from '@brigadasos/nadeshiko-shared/ankiAddon';
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { config } from '@config/config';
import { escapeLikePattern } from '@lib/utils/escapeLikePattern';
import { getMediaCoverUrl } from '@lib/utils/storage';
import type { SegmentStorage } from '@app/models';
import type { User } from '@app/models/User';
import { MAX_PROGRESS_TITLES, readTitleProgress } from '@app/services/media/titleProgress';
import type { Db } from '@app/services/study/db';
import { loadWordHistory } from '@app/services/vocabulary/history';
import { resolveUserSmartSearchAccess } from '@app/services/vocabulary/quota';
import { requestTitleProgress } from '@app/workers/titleProgressQueue';
import { titleOf } from './scenes';

/** The panel under the decks of the reader's Anki. Everything in it is stored ahead: nothing is counted here. */

interface TitleRow {
  id: number;
  public_id: string;
  slug: string;
  japanese_name: string;
  romaji_name: string;
  english_name: string;
  storage: SegmentStorage;
  storage_base_path: string;
}

const COLUMNS =
  'm.id, m.public_id, m.slug, m.japanese_name, m.romaji_name, m.english_name, m.storage, m.storage_base_path';

/** The titles that their decks are made of, those of the last deck first. */
const ofDecks = (db: Db, userId: number): Promise<TitleRow[]> =>
  db.query(
    `SELECT ${COLUMNS} FROM "Media" m JOIN (
       SELECT s.media_id, max(s.id) AS last FROM "StudySource" s
         JOIN "StudyDeck" d ON d.id = s.deck_id AND d.removed_at IS NULL
        WHERE s.user_id = $1 AND s.media_id IS NOT NULL AND s.active AND s.removed_at IS NULL GROUP BY s.media_id
     ) theirs ON theirs.media_id = m.id ORDER BY theirs.last DESC LIMIT ${MAX_PROGRESS_TITLES}`,
    [userId],
  );

/** The ones that they are watching, by the AniList or MAL that they have linked. */
const watched = (db: Db, userId: number): Promise<TitleRow[]> =>
  db.query(
    `SELECT ${COLUMNS} FROM "Media" m JOIN (
       SELECT media_id, max(updated_at) AS last FROM "UserMediaProgress"
        WHERE user_id = $1 AND media_id IS NOT NULL AND status = 'WATCHING' GROUP BY media_id
     ) theirs ON theirs.media_id = m.id ORDER BY theirs.last DESC, m.id LIMIT ${MAX_PROGRESS_TITLES}`,
    [userId],
  );

const pinned = (db: Db, ids: readonly string[]): Promise<TitleRow[]> =>
  db.query(
    `SELECT ${COLUMNS} FROM "Media" m WHERE m.public_id = ANY($1::text[])
      ORDER BY array_position($1::text[], m.public_id::text)`,
    [ids],
  );

/** Who has not chosen gets the titles of their decks, or the ones they are watching if those have none. */
async function chosen(
  db: Db,
  userId: number,
  from: ProgressFrom | null,
  pins: readonly string[],
): Promise<{ from: ProgressFrom; rows: TitleRow[] }> {
  if (from === 'pinned') return { from, rows: await pinned(db, pins) };
  if (from === 'watching') return { from, rows: await watched(db, userId) };
  const rows = await ofDecks(db, userId);
  if (from === null && rows.length === 0) {
    const watching = await watched(db, userId);
    if (watching.length > 0) return { from: 'watching', rows: watching };
  }
  return { from: 'decks', rows };
}

const nameOf = (row: TitleRow, preferences: User['preferences'] | null): string =>
  titleOf({ nameEn: row.english_name, nameRomaji: row.romaji_name, nameJa: row.japanese_name }, preferences ?? {});

export const isProgressFrom = (value: unknown): value is ProgressFrom => PROGRESS_FROM.includes(value as ProgressFrom);

export async function addonProgress(
  db: DataSource,
  user: User,
  { from: asked, pins }: { from: ProgressFrom | null; pins: readonly string[] },
): Promise<AddonProgress> {
  const page = `${config.BASE_URL}/study#show`;
  const [[words], { from, rows }] = await Promise.all([
    db.query('SELECT known_count AS known, revision FROM "UserVocabulary" WHERE user_id = $1', [user.id]) as Promise<
      Array<{ known: number; revision: number }>
    >,
    chosen(db, user.id, asked, pins),
  ]);
  if (!words?.known) return { known: 0, history: [], from, titles: [], pending: false, page };
  const ids = rows.map(({ id }) => id);
  const [history, { titles: counted, stale, missing }, access] = await Promise.all([
    loadWordHistory(db, user.id),
    readTitleProgress(db, user.id, ids, words.revision),
    resolveUserSmartSearchAccess(user),
  ]);
  if (stale.length + missing.length > 0) await requestTitleProgress(user.id, [...stale, ...missing]);
  // The same rule as on the page of a title: how many sentences they would understand is for members.
  const hasSentences = isSmartSearchFilterAllowed(access);
  const titles = rows.flatMap((row): AddonTitle[] => {
    const progress = counted.get(row.id);
    if (!progress) return [];
    const { sentences, nearly, ...ofWords } = progress;
    return [
      {
        id: row.public_id,
        title: nameOf(row, user.preferences),
        url: `${config.BASE_URL}/media/${row.slug}`,
        cover: getMediaCoverUrl({ storage: row.storage, storageBasePath: row.storage_base_path }),
        ...ofWords,
        sentences: hasSentences ? sentences : null,
        nearly: hasSentences ? nearly : null,
      },
    ];
  });
  return { known: words.known, history, from, titles, pending: missing.length > 0, page };
}

const FOUND = 12;

/** What the reader can pin: what they look for, or their own while they look for nothing. */
export async function addonTitles(db: Db, user: User, query: string): Promise<AddonTitles> {
  const rows = query
    ? ((await db.query(
        `SELECT ${COLUMNS} FROM "Media" m
          WHERE m.english_name ILIKE $1 OR m.romaji_name ILIKE $1 OR m.japanese_name ILIKE $1
          ORDER BY m.anilist_popularity DESC NULLS LAST, m.id LIMIT ${FOUND}`,
        [`%${escapeLikePattern(query)}%`],
      )) as TitleRow[])
    : [...(await ofDecks(db, user.id)), ...(await watched(db, user.id))];
  const once = new Map(rows.map((row) => [row.public_id, nameOf(row, user.preferences)]));
  return { titles: [...once].map(([id, title]) => ({ id, title })) };
}
