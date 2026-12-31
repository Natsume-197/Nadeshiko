import '@config/boot';
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { isSaidWordVersion } from '@brigadasos/nadeshiko-shared/saidWords';
import { takeLessons } from '@app/services/admin/modelTitles';
import { AppDataSource as db } from '@config/database';
import { logger } from '@config/log';
import { runWithDatabase } from './lib/runWithDatabase';

/** Writes what admins decided in /admin/words as lessons for the next version of our model, a line for each word:
 * `npm run media:said-lessons -- --for v2 --file lessons.jsonl`. They are marked as taught to it, so that they do not count
 * when the page says how much that version, or a later one, agrees with the admins. */
const { values } = parseArgs({ options: { for: { type: 'string' }, file: { type: 'string' } } });

runWithDatabase('media:said-lessons', async () => {
  if (!values.file || !isSaidWordVersion(values.for)) throw new Error('Expected --for v2 --file lessons.jsonl');
  await db.initialize();
  const lessons = await takeLessons(db, values.for);
  await writeFile(values.file, lessons.map((lesson) => `${JSON.stringify(lesson)}\n`).join(''));
  logger.info({ lessons: lessons.length, version: values.for }, 'The lessons are written');
});
