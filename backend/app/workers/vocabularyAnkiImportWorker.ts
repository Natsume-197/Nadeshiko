import type { Job, PgBoss } from 'pg-boss';
import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import {
  failInterruptedAnkiImports,
  failLostAnkiImport,
  processAnkiImportJob,
} from '@app/services/vocabulary/ankiImport';
import { loadWordAttributionLookup } from '@app/services/search/segmentDocument/wordAttributionLookup';
import { VOCABULARY_ANKI_IMPORT_DLQ, VOCABULARY_ANKI_IMPORT_QUEUE } from './queueNames';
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

  // Jobs that died without settling their import (process gone, expiry, a throw before the claim).
  await boss.work<VocabularyAnkiImportPayload>(
    VOCABULARY_ANKI_IMPORT_DLQ,
    { batchSize: 1 },
    instrumentedHandler(VOCABULARY_ANKI_IMPORT_DLQ, async (jobs: Job<VocabularyAnkiImportPayload>[]) => {
      for (const job of jobs) {
        if (await failLostAnkiImport(job.data.importId)) {
          logger.warn({ importId: job.data.importId }, 'Anki import job was lost; import marked failed');
        }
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
