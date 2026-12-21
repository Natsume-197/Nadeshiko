import '@config/boot';
import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import { refreshAllKanjiSentences } from '@app/services/dictionary/kanjiSentences';
import { runWithDatabase } from './lib/runWithDatabase';

/** Store every jōyō and JLPT kanji page's sentences and counts (`app/services/dictionary/kanjiSentences.ts`), so a
 * visit reads them. The `jobs` role does this nightly; run it to fill the table sooner. Safe to rerun.
 *
 *   npm run dictionary:kanji-sentences
 */
runWithDatabase('dictionary:kanji-sentences', async () => {
  await AppDataSource.initialize();
  const result = await refreshAllKanjiSentences(AppDataSource);
  logger.info(result, 'kanji page sentences stored');
  if (result.failed > 0) throw new Error(`${result.failed} kanji failed; they keep their old rows until the next run`);
});
