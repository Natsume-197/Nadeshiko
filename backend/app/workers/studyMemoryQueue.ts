/**
 * Fitting the scheduling weights to each reader's answers. The web schedules it; the `jobs` role works it
 * (`bin/similarityWorker.ts`), because training takes a processor for a while.
 */

/** Once an hour, away from the nightly sweeps' minutes. */
export const STUDY_MEMORY_CRON = '40 * * * *';

/** pg-boss measures these in seconds. */
export const STUDY_MEMORY_QUEUE_OPTIONS = {
  retryLimit: 0,
  retryDelay: 0,
  expireInSeconds: 3000,
  retentionSeconds: 3600,
};
