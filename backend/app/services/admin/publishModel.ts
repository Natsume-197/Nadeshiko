import { In } from 'typeorm';
import { Segment } from '@app/models';
import { SegmentIndexer } from '@app/services/search/segmentDocument/SegmentIndexer';
import { client, INDEX_NAME } from '@config/elasticsearch';
import { AppDataSource as db } from '@config/database';
import { logger } from '@config/log';
export async function publish(id: number) {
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
