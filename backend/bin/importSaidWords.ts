import '@config/boot';
import { publish } from '@app/services/admin/publishModel';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import type { FoundSaidWord } from '@app/services/search/segmentDocument/saidWords';
import { prepareRelease } from '@app/services/admin/modelRelease';
import { AppDataSource as db } from '@config/database';
import { logger } from '@config/log';
import { runWithDatabase } from './lib/runWithDatabase';

// Preview first. Repeat with --apply <preview id>. After an interrupted index use --resume <id>.
const { values } = parseArgs({
  options: {
    media: { type: 'string' },
    file: { type: 'string' },
    source: { type: 'string' },
    apply: { type: 'string' },
    resume: { type: 'string' },
  },
});
function releaseId(raw: string) {
  if (!/^[1-9]\d*$/.test(raw)) throw new Error('Invalid release ID');
  return Number(raw);
}
runWithDatabase('media:said-words', async () => {
  await db.initialize();
  if (values.resume !== undefined) return publish(releaseId(values.resume));
  if (!values.file || !values.source) throw new Error('Expected --media 1,64 --file predictions.jsonl --source v1');
  const media = (values.media ?? '').split(',').map(Number);
  const words: FoundSaidWord[] = (await readFile(values.file, 'utf8'))
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
  if (!words.length) throw new Error('Empty predictions file');
  const apply = values.apply === undefined ? undefined : releaseId(values.apply);
  const { id, report } = await prepareRelease(db, media, values.source, words, apply);
  const summary = report.map(({ mediaId, previous, manual, changes }) => ({
    mediaId,
    previous,
    manual,
    changes: changes.length,
    review: changes.filter((x) => x.reviewed > 0).length,
  }));
  logger.info(
    { id, summary },
    apply ? 'Applying release' : 'Preview saved. Inspect in Study > Cards, then repeat with --apply ' + id,
  );
  if (apply) await publish(id);
});
