import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { DataSource } from 'typeorm';
import {
  type AnkiAbout,
  LINK_CODE_LENGTH,
  LINK_CODE_LETTERS,
  showLinkCode,
} from '@brigadasos/nadeshiko-shared/ankiAddon';
import { ApiPermission } from '@app/models';
import { InternalServerError } from '@app/errors';
import { captureApiKeyCreated } from '@app/services/analytics/posthog';
import type { Db } from '@app/services/study/db';
import { auth, BETTER_AUTH_API_PERMISSION_RESOURCE } from '@config/auth';
import { config } from '@config/config';
import { addLink } from './links';

/**
 * Linking an Anki with a code. The add-on shows the code and keeps a secret of its own; the reader says yes to the code
 * on the site; and the secret, of which we only have the hash, collects a new key once.
 */

const LIVE_MINUTES = 10;
/** Seconds between two questions of the add-on while the reader answers. */
const ASK_EVERY = 2;
/** Requests of a key with no pause of a minute among them, which is how they are counted: the files of the largest deck
 * are a thousand. What it may ask in one minute is what any address may. */
const KEY_REQUESTS = 3_000;

const hashOf = (device: string): string => createHash('sha256').update(device).digest('hex');

export async function createCode(db: Db, about: AnkiAbout) {
  const device = randomBytes(32).toString('base64url');
  const letters = Array.from(
    { length: LINK_CODE_LENGTH },
    () => LINK_CODE_LETTERS[randomInt(LINK_CODE_LETTERS.length)],
  );
  await db.query(
    `INSERT INTO "AnkiLinkCode" (device_hash, code, about, expires_at)
     VALUES ($1, $2, $3::jsonb, now() + $4 * interval '1 minute')`,
    [hashOf(device), letters.join(''), JSON.stringify(about), LIVE_MINUTES],
  );
  const code = showLinkCode(letters.join(''));
  return {
    device,
    code,
    url: `${config.BASE_URL}/link/anki?code=${code}`,
    expiresIn: LIVE_MINUTES * 60,
    every: ASK_EVERY,
  };
}

/** A code that waits for its reader's answer. */
const WAITING = 'code = $1 AND answered_at IS NULL AND expires_at > now()';

export async function findCode(db: Db, code: string): Promise<{ about: AnkiAbout; createdAt: number } | null> {
  const [found]: Array<{ about: AnkiAbout; created_at: Date }> = await db.query(
    `SELECT about, created_at FROM "AnkiLinkCode" WHERE ${WAITING}`,
    [code],
  );
  return found ? { about: found.about, createdAt: found.created_at.getTime() } : null;
}

/** The reader's yes or no. False when no such code waits for it. A yes at the last second still gets its key. */
export async function answerCode(db: Db, userId: number, code: string, approve: boolean): Promise<boolean> {
  const answered: unknown[] = await db.query(
    `WITH answered AS (
       UPDATE "AnkiLinkCode"
          SET user_id = $2, approved = $3, answered_at = now(),
              expires_at = GREATEST(expires_at, now() + interval '1 minute')
        WHERE ${WAITING} RETURNING 1
     ) SELECT 1 FROM answered`,
    [code, userId, approve],
  );
  return answered.length > 0;
}

type Collected = { key: string; account: { name: string } } | { status: 'waiting' | 'refused' | 'expired' };

/** What there is for the add-on that holds this secret: its key, only the first time, or how its code stands. */
export async function collectKey(dataSource: DataSource, device: string): Promise<Collected> {
  const hash = hashOf(device);
  // The code goes and the key comes at once: without a key, the code is still there for the next question.
  const collected = await dataSource.transaction(async (db) => {
    const [code]: Array<{ user_id: number; about: AnkiAbout; username: string }> = await db.query(
      `WITH code AS (
         DELETE FROM "AnkiLinkCode" WHERE device_hash = $1 AND approved AND expires_at > now() RETURNING user_id, about
       ) SELECT code.*, u.username FROM code JOIN "User" u ON u.id = code.user_id`,
      [hash],
    );
    if (!code) return null;
    const { id, key } = await createKey(code.user_id);
    await addLink(db, code.user_id, id, code.about);
    return { key, account: { name: code.username } };
  });
  if (collected) return collected;

  const [code]: Array<{ approved: boolean | null; live: boolean }> = await dataSource.query(
    `SELECT approved, expires_at > now() AS live FROM "AnkiLinkCode" WHERE device_hash = $1`,
    [hash],
  );
  if (code?.approved === false) return { status: 'refused' };
  return { status: code?.live ? 'waiting' : 'expired' };
}

/** `auth.api` does not know the plugin's methods. */
type CreateApiKey = (args: {
  body: {
    name: string;
    userId: string;
    permissions: Record<string, string[]>;
    rateLimitMax: number;
    rateLimitTimeWindow: number;
  };
}) => Promise<{ id: string; key: string } | null>;

/** Only here is a key given this permission: it is not among the ones a reader can choose. */
async function createKey(userId: number): Promise<{ id: string; key: string }> {
  const scopes = [ApiPermission.USE_ANKI_ADDON];
  const created = await (auth.api as unknown as { createApiKey: CreateApiKey }).createApiKey({
    body: {
      name: 'Anki add-on',
      userId: String(userId),
      permissions: { [BETTER_AUTH_API_PERMISSION_RESOURCE]: scopes },
      rateLimitMax: KEY_REQUESTS,
      rateLimitTimeWindow: 60_000,
    },
  });
  if (!created?.key) throw new InternalServerError('The key of the Anki add-on was not created');
  captureApiKeyCreated({ userId, scopes });
  return created;
}
