import type { Job, JobWithMetadata, PgBoss } from 'pg-boss';
import { AppDataSource } from '@config/database';
import { sweepTrashSoon } from '@app/services/anki/deck/files';
import { loadWordAttributionLookup } from '@app/services/search/segmentDocument/wordAttributionLookup';
import { failImport } from '@app/services/study/import/batches';
import { applyImport, checkImport } from '@app/services/study/import/bring';
import { getPgBoss } from './pgBossClient';
import { STUDY_IMPORT_QUEUE } from './queueNames';
import { requestStudyVocabulary } from './studyVocabularyQueue';
import { instrumentedHandler } from './workerInstrumentation';

export interface StudyImportJob {
  batchId: string;
  /** `check` finds the words and says what would come in; `apply` brings them in. */
  step: 'check' | 'apply';
}

/** pg-boss measures these in seconds. Both steps go on from where they were, so a job that dies is tried again. */
export const STUDY_IMPORT_QUEUE_OPTIONS = {
  retryLimit: 2,
  retryDelay: 15,
  expireInSeconds: 1800,
  heartbeatSeconds: 120,
  retentionSeconds: 86400,
};

/** How long one job brings cards in before the next reader's import gets its turn. */
const TURN_MS = 30_000;

export async function requestStudyImport(job: StudyImportJob): Promise<void> {
  await getPgBoss().send(STUDY_IMPORT_QUEUE, job);
}

/** Leaves the work to a job. Without one the import would wait for ever, so it goes back to where it can be asked for. */
export async function startImportJob(id: number, step: StudyImportJob['step']): Promise<void> {
  try {
    await requestStudyImport({ batchId: String(id), step });
  } catch (error) {
    await failImport(AppDataSource, id);
    throw error;
  }
}

async function runStudyImport({ batchId, step }: StudyImportJob): Promise<void> {
  const lookup = await loadWordAttributionLookup();
  // It comes back empty when it cannot be read, and then no word would be found.
  if (lookup.words.size === 0) throw new Error('The dictionary is not loaded');
  if (step === 'check') return checkImport(AppDataSource, batchId, lookup);
  const applied = await applyImport(AppDataSource, batchId, lookup, Date.now() + TURN_MS);
  if (!applied) return;
  if (!applied.ended) return requestStudyImport({ batchId, step });
  // Of a deck of their Anki that is only here now.
  sweepTrashSoon(AppDataSource);
  await requestStudyVocabulary(applied.userId);
}

export async function registerStudyImportWorker(boss: PgBoss): Promise<void> {
  await boss.work<StudyImportJob>(
    STUDY_IMPORT_QUEUE,
    { batchSize: 1, includeMetadata: true },
    instrumentedHandler(STUDY_IMPORT_QUEUE, async (jobs: Job<StudyImportJob>[]) => {
      for (const job of jobs as JobWithMetadata<StudyImportJob>[]) {
        try {
          await runStudyImport(job.data);
        } catch (error) {
          if (job.retryCount >= job.retryLimit) await failImport(AppDataSource, job.data.batchId);
          throw error;
        }
      }
    }),
  );
}
