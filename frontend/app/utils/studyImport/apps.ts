import type { ImportSource } from '@brigadasos/nadeshiko-shared/studyImport';

/** Their names, which are the same in every language. */
export const APP_NAMES: Record<ImportSource, string> = {
  anki: 'Anki',
  jiten: 'Jiten',
  jpdb: 'jpdb',
  nadeshiko: 'Nadeshiko',
};

/** Where each site gives the reader their file. */
export const EXPORT_PAGES: Partial<Record<ImportSource, string>> = {
  jiten: 'https://jiten.moe/settings/vocabulary?export=complete-vocabulary',
  jpdb: 'https://jpdb.io/settings',
};
