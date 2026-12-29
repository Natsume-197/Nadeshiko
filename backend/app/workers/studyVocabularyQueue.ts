import type { Job, PgBoss } from 'pg-boss';
import { AppDataSource } from '@config/database';
import { logger } from '@config/log';
import { syncStudyVocabulary } from '@app/services/study/vocabulary';
import { getOptionalPgBoss } from './pgBossClient';
import { STUDY_VOCABULARY_QUEUE } from './queueNames';
import { instrumentedHandler } from './workerInstrumentation';

interface StudyVocabularyJob {
  userId: number;
}

/** pg-boss measures these in seconds. */
export const STUDY_VOCABULARY_QUEUE_OPTIONS = {
  retryLimit: 3,
  retryDelay: 60,
  retryBackoff: true,
  expireInSeconds: 300,
  retentionSeconds: 86400,
};

/** A session ends by itself or by closing the tab, so the vocabulary follows a few minutes behind the answers. */
const DEBOUNCE_SECONDS = 300;

/** Asks for the reader's vocabulary to catch up with their cards. Never throws: the end of a session does it too. */
export async function requestStudyVocabulary(userId: number): Promise<void> {
  const boss = getOptionalPgBoss();
  if (!boss) return;
  const data: StudyVocabularyJob = { userId };
  try {
    await boss.sendDebounced(STUDY_VOCABULARY_QUEUE, data, null, DEBOUNCE_SECONDS, `${userId}`);
  } catch (error) {
    logger.warn({ err: error, userId }, 'Could not request a study vocabulary update');
  }
}

export async function registerStudyVocabularyWorker(boss: PgBoss): Promise<void> {
  await boss.work<StudyVocabularyJob>(
    STUDY_VOCABULARY_QUEUE,
    { batchSize: 1 },
    instrumentedHandler(STUDY_VOCABULARY_QUEUE, async (jobs: Job<StudyVocabularyJob>[]) => {
      for (const job of jobs) await syncStudyVocabulary(AppDataSource, job.data.userId);
    }),
  );
}
