import { createReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Readable } from 'node:stream';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getR2StorageConfig, r2Client } from '@app/services/dictionary/custom/r2Storage';
import { config } from '@config/config';

/** Where the files of the decks are: the private store of the readers' dictionaries, or its folder in development. */

const objectOf = (prefix: string, key: string) => [prefix, 'anki', key].filter(Boolean).join('/');
const pathOf = (key: string) => join(config.USER_DICTIONARIES_DIR, 'anki', key);

export async function putFile(key: string, bytes: Uint8Array): Promise<void> {
  const r2 = getR2StorageConfig();
  if (r2) {
    await r2Client(r2).send(
      new PutObjectCommand({
        Bucket: r2.bucket,
        Key: objectOf(r2.prefix, key),
        Body: bytes,
        ContentLength: bytes.length,
      }),
    );
    return;
  }
  const path = pathOf(key);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
}

/** The bytes of a file from `start` to `end`, both included. */
export async function readFile(key: string, { start, end }: { start: number; end: number }): Promise<Readable> {
  const r2 = getR2StorageConfig();
  if (!r2) return createReadStream(pathOf(key), { start, end });
  const { Body } = await r2Client(r2).send(
    new GetObjectCommand({ Bucket: r2.bucket, Key: objectOf(r2.prefix, key), Range: `bytes=${start}-${end}` }),
  );
  return Body as Readable;
}

/** One that is not there is as good as removed. */
export async function removeFile(key: string): Promise<void> {
  const r2 = getR2StorageConfig();
  if (r2) await r2Client(r2).send(new DeleteObjectCommand({ Bucket: r2.bucket, Key: objectOf(r2.prefix, key) }));
  else await rm(pathOf(key), { force: true });
}
