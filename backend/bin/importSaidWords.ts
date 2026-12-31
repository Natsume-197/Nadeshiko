import '@config/boot';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { keepAnswers, type ModelWord, publishTitle, saveReading } from '@app/services/admin/modelReading';
import { isSaidWordVersion } from '@brigadasos/nadeshiko-shared/saidWords';
import { MODEL_VERSION } from '@app/services/admin/modelTitles';
import { Segment } from '@app/models';
import { AppDataSource as db } from '@config/database';
import { logger } from '@config/log';
import { runWithDatabase } from './lib/runWithDatabase';

/** Puts in place what our model found in some titles that were read in another computer:
 * `npm run media:said-words -- --media 1,64 --file words.jsonl [--source v1]`, a line for each word where it is at least 90%
 * sure of another one. A title with no line in the file goes back to how it was before the model. What another version than
 * the one in use says changes nothing: it is kept to be compared in /admin/words. */
const { values } = parseArgs({
  options: { media: { type: 'string' }, file: { type: 'string' }, source: { type: 'string', default: MODEL_VERSION } },
});

runWithDatabase('media:said-words', async () => {
  const titles = (values.media ?? '').split(',').map(Number);
  if (!values.file || !titles.every((id) => Number.isSafeInteger(id) && id > 0) || !isSaidWordVersion(values.source)) {
    throw new Error('Expected --media 1,64 --file words.jsonl [--source v1]');
  }
  const words: ModelWord[] = (await readFile(values.file, 'utf8'))
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
  await db.initialize();
  const rows: Array<Pick<Segment, 'id' | 'mediaId'>> = await db.query(
    'SELECT id, media_id AS "mediaId" FROM "Segment" WHERE id = ANY($1::int[])',
    [[...new Set(words.map((word) => word.segmentId))]],
  );
  const titleOf = new Map(rows.map(({ id, mediaId }) => [id, mediaId]));
  if (!words.every((word) => titles.includes(titleOf.get(word.segmentId) ?? 0))) {
    throw new Error('The file has words of other titles');
  }
  for (const title of new Set(titles)) {
    const own = words.filter((word) => titleOf.get(word.segmentId) === title);
    const isInUse = values.source === MODEL_VERSION;
    await db.transaction((tx) => (isInUse ? saveReading : keepAnswers)(tx, title, values.source, own));
    if (isInUse) await publishTitle(db, title);
    logger.info({ title, words: own.length, isInUse }, 'What the model says is kept');
  }
});
