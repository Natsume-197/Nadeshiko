export const ES_SYNC_CREATE_QUEUE = 'es-sync-create';
export const ES_SYNC_UPDATE_QUEUE = 'es-sync-update';
export const ES_SYNC_DELETE_QUEUE = 'es-sync-delete';
export const EMAIL_SEND_QUEUE = 'email-send';
export const EMAIL_LIFECYCLE_QUEUE = 'email-lifecycle-sweep';
export const ACTIVITY_RETENTION_QUEUE = 'activity-retention-cleanup';
export const AFFINITY_RETENTION_QUEUE = 'affinity-retention-cleanup';
export const TOKEN_PARSE_QUEUE = 'segment-token-parse';
export const TOKEN_SWEEP_QUEUE = 'segment-token-sweep';
export const DICTIONARY_REFRESH_QUEUE = 'dictionary-refresh';
export const RECURRING_RECOMPUTE_QUEUE = 'segment-recurring-recompute';
export const RECURRING_SWEEP_QUEUE = 'segment-recurring-sweep';
export const PATREON_MEMBERSHIP_REFRESH_QUEUE = 'patreon-membership-refresh';
export const USER_DICTIONARY_IMPORT_QUEUE = 'user-dictionary-import';
export const USER_DICTIONARY_MAINTENANCE_QUEUE = 'user-dictionary-maintenance';
export const WORD_WATCH_FIRST_QUEUE = 'word-watch-first';
export const WORD_WATCH_DIGEST_QUEUE = 'word-watch-digest';
export const TRACKER_SYNC_QUEUE = 'tracker-sync';
export const NOTIFICATION_BROADCAST_QUEUE = 'notification-broadcast';
export const EMAIL_BROADCAST_QUEUE = 'email-broadcast';
export const VOCABULARY_ANKI_IMPORT_QUEUE = 'vocabulary-anki-import';
/** Dead letter queue of VOCABULARY_ANKI_IMPORT_QUEUE: imports whose job died without settling them. */
export const VOCABULARY_ANKI_IMPORT_DLQ = 'vocabulary-anki-import-dlq';
/** Similar-title rebuilds. The web only sends to it; the `jobs` role works it (`bin/similarityWorker.ts`). */
export const MEDIA_SIMILARITY_QUEUE = 'media-similarity';
/** Stored episode and title figures. The web sends to it and schedules the nightly pass; the `jobs` role works it. */
export const MEDIA_EPISODE_FIGURES_QUEUE = 'media-episode-figures';
/** Brings a reader's vocabulary up to date with their study cards (`studyVocabularyQueue.ts`). */
export const STUDY_VOCABULARY_QUEUE = 'study-vocabulary';
/** Finds the words of a study import, then brings its cards in (`studyImportQueue.ts`). */
export const STUDY_IMPORT_QUEUE = 'study-import';
/** Sends the study reminders whose hour has come (`studyReminderQueue.ts`). */
export const STUDY_REMINDER_QUEUE = 'study-reminder';
/** Fits the scheduling weights to readers' answers. Scheduled by the web, worked by the `jobs` role. */
export const STUDY_MEMORY_QUEUE = 'study-memory';
/** How much of their titles a reader knows. The web only sends to it; the `jobs` role works it. */
export const TITLE_PROGRESS_QUEUE = 'title-progress';

const ES_SYNC_QUEUES = [ES_SYNC_CREATE_QUEUE, ES_SYNC_UPDATE_QUEUE, ES_SYNC_DELETE_QUEUE] as const;

export const ALL_QUEUES = [
  ES_SYNC_CREATE_QUEUE,
  ES_SYNC_UPDATE_QUEUE,
  ES_SYNC_DELETE_QUEUE,
  EMAIL_SEND_QUEUE,
  EMAIL_LIFECYCLE_QUEUE,
  ACTIVITY_RETENTION_QUEUE,
  AFFINITY_RETENTION_QUEUE,
  TOKEN_PARSE_QUEUE,
  TOKEN_SWEEP_QUEUE,
  DICTIONARY_REFRESH_QUEUE,
  RECURRING_RECOMPUTE_QUEUE,
  RECURRING_SWEEP_QUEUE,
  PATREON_MEMBERSHIP_REFRESH_QUEUE,
  USER_DICTIONARY_IMPORT_QUEUE,
  USER_DICTIONARY_MAINTENANCE_QUEUE,
  WORD_WATCH_FIRST_QUEUE,
  WORD_WATCH_DIGEST_QUEUE,
  TRACKER_SYNC_QUEUE,
  NOTIFICATION_BROADCAST_QUEUE,
  EMAIL_BROADCAST_QUEUE,
  VOCABULARY_ANKI_IMPORT_QUEUE,
  VOCABULARY_ANKI_IMPORT_DLQ,
  MEDIA_SIMILARITY_QUEUE,
  MEDIA_EPISODE_FIGURES_QUEUE,
  STUDY_VOCABULARY_QUEUE,
  STUDY_IMPORT_QUEUE,
  STUDY_REMINDER_QUEUE,
  STUDY_MEMORY_QUEUE,
  TITLE_PROGRESS_QUEUE,
] as const;

export type EsSyncQueueName = (typeof ES_SYNC_QUEUES)[number];
