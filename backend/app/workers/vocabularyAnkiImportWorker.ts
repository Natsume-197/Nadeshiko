import type { Job, PgBoss } from 'pg-boss';
import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import { failInterruptedAnkiImports, processAnkiImportJob } from '@app/services/vocabulary/ankiImport';
import { loadWordAttributionLookup } from '@app/services/search/segmentDocument/wordAttributionLookup';
import { VOCABULARY_ANKI_IMPORT_QUEUE } from './queueNames';
import { instrumentedHandler } from './workerInstrumentation';

export interface VocabularyAnkiImportPayload {
  importId: number;
}

/** Applies staged AnkiConnect uploads one at a time, off the request path (`ankiImport.ts`). */
export async function registerVocabularyAnkiImportWorker(boss: PgBoss): Promise<void> {
  await boss.work<VocabularyAnkiImportPayload>(
    VOCABULARY_ANKI_IMPORT_QUEUE,
    { batchSize: 1 },
    instrumentedHandler(VOCABULARY_ANKI_IMPORT_QUEUE, async (jobs: Job<VocabularyAnkiImportPayload>[]) => {
      for (const job of jobs) {
        // Failures are recorded on the import row and reported to PostHog inside; the job itself succeeds.
        await processAnkiImportJob(job.data.importId);
      }
    }),
  );

  await failInterruptedAnkiImports(AppDataSource).catch((error) =>
    logger.warn({ err: error }, 'Could not mark interrupted Anki imports at boot'),
  );

  // Preload the compact JMdict snapshot at boot; it stays resident (`wordAttributionLookup.ts`), so no import pays
  // for loading it.
  void loadWordAttributionLookup().catch((error) =>
    logger.warn({ err: error }, 'Could not preload the JMdict attribution snapshot'),
  );
}
