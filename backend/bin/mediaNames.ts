import '@config/boot';
import { parseArgs } from 'node:util';
import { In } from 'typeorm';
import { Segment } from '@app/models';
import { tagSegments } from '@app/services/grammar/store';
import { pendingMediaNames, refreshAllMediaNames } from '@app/services/mediaNames/refresh';
import { forgetNameByHand, setNameByHand } from '@app/services/mediaNames/store';
import { SegmentIndexer } from '@app/services/search/segmentDocument/SegmentIndexer';
import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import { runWithDatabase } from './lib/runWithDatabase';

/**
 * Find how each title reads its names and correct its sentences (`app/services/mediaNames/refresh.ts`).
 *
 *   npm run media:names                               # titles never looked at, or with older rules
 *   npm run media:names -- --all                      # every title: `data:sync` runs it (`media_names`)
 *   npm run media:names -- --media 83                 # one title
 *   npm run media:names -- --media 83 --set 月=らいと   # correct a name by hand, or join it: --set 照橋=てるはし
 *   npm run media:names -- --media 83 --reject 月      # leave it as the parser has it
 *   npm run media:names -- --media 83 --forget 月      # undo either
 *   npm run media:names -- --review [--media 83]      # list the doubtful ones, which are not applied
 *
 * With `--media` the sentences that change are sent to search at once; without it `data:sync` does that afterwards.
 */
const { values } = parseArgs({
  options: {
    all: { type: 'boolean', default: false },
    media: { type: 'string' },
    set: { type: 'string', multiple: true, default: [] },
    reject: { type: 'string', multiple: true, default: [] },
    forget: { type: 'string', multiple: true, default: [] },
    review: { type: 'boolean', default: false },
  },
});

const INDEX_BATCH = 500;

async function index(ids: number[]): Promise<void> {
  for (let start = 0; start < ids.length; start += INDEX_BATCH) {
    const segments = await Segment.find({ where: { id: In(ids.slice(start, start + INDEX_BATCH)) } });
    await tagSegments(AppDataSource, segments);
    const { failed } = await SegmentIndexer.bulkIndex(segments);
    if (failed > 0) throw new Error(`${failed} sentence(s) could not be sent to search`);
  }
}

async function listReview(mediaId: number | null): Promise<void> {
  const rows: Array<Record<string, unknown>> = await AppDataSource.query(
    `SELECT n.media_id AS media, m.romaji_name AS title, n.surface, n.reading, n.reason, n.supported, n.sentences, n.wrong
       FROM "MediaName" n JOIN "Media" m ON m.id = n.media_id
      WHERE n.status = 'review' AND ($1::int IS NULL OR n.media_id = $1) ORDER BY n.wrong DESC, n.media_id, n.surface`,
    [mediaId],
  );
  console.table(rows);
}

runWithDatabase('media:names', async () => {
  const mediaId = values.media === undefined ? null : Number(values.media);
  if (mediaId !== null && !Number.isInteger(mediaId)) throw new Error(`--media expects a title id: ${values.media}`);
  const byHand = values.set.length + values.reject.length + values.forget.length > 0;
  if (byHand && mediaId === null) throw new Error('--set, --reject and --forget need --media');

  await AppDataSource.initialize();
  if (values.review) return listReview(mediaId);

  if (mediaId !== null) {
    for (const pair of values.set) {
      const [surface, reading] = pair.split('=');
      if (!surface || !reading || !/^[ぁ-ゖー]+$/.test(reading)) {
        throw new Error(`--set expects a name and its reading in hiragana, as 月=らいと: ${pair}`);
      }
      await setNameByHand(AppDataSource, mediaId, surface, reading);
    }
    for (const surface of values.reject) await setNameByHand(AppDataSource, mediaId, surface, null);
    for (const surface of values.forget) await forgetNameByHand(AppDataSource, mediaId, surface);
  }

  const titles =
    mediaId !== null
      ? [mediaId]
      : values.all
        ? ((await AppDataSource.query('SELECT id FROM "Media" ORDER BY id')) as Array<{ id: number }>).map(
            ({ id }) => id,
          )
        : await pendingMediaNames(AppDataSource);
  const result = await refreshAllMediaNames(
    AppDataSource,
    titles,
    mediaId === null ? {} : { onChanged: (ids) => index(ids) },
  );
  logger.info(result, 'title names refreshed');
  if (result.failed > 0) throw new Error(`${result.failed} title(s) failed; they stay pending for the next run`);
});
