import '@config/boot';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { In } from 'typeorm';
import { Segment } from '@app/models';
import type { FoundSaidWord } from '@app/services/search/segmentDocument/saidWords';
import { prepareRelease } from '@app/services/admin/modelRelease';
import { SegmentIndexer } from '@app/services/search/segmentDocument/SegmentIndexer';
import { AppDataSource as db } from '@config/database';
import { client, INDEX_NAME } from '@config/elasticsearch';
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
async function publish(id: number) {
  const [row] = await db.query(
    'SELECT segments FROM "WordModelRelease" WHERE id=$1 AND applied_at IS NOT NULL AND indexed_at IS NULL',
    [id],
  );
  if (!row) throw new Error('No pending index for this release');
  const ids: number[] = row.segments;
  for (let i = 0; i < ids.length; i += 500) {
    const batch = ids.slice(i, i + 500);
    const segments = await Segment.find({ where: { id: In(batch) } });
    const result = await SegmentIndexer.bulkIndex(segments);
    if (result.failed || result.succeeded !== batch.length)
      throw new Error('Incomplete index. Retry with --resume ' + id);
  }
  await client.indices.refresh({ index: INDEX_NAME });
  await db.query('UPDATE "WordModelRelease" SET indexed_at=clock_timestamp(), segments=NULL WHERE id=$1', [id]);
  logger.info({ id, sentences: ids.length }, 'Model indexed');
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
