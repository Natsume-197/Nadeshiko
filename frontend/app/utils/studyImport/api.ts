import type { ImportStart, MissingFile, OwnFilesHere, StudyImport } from '@brigadasos/nadeshiko-shared/studyImport';
import { apiErrorStatus, handleApiError, isMissing } from '~/utils/apiError';
import { posthog } from '~/utils/posthogClient';
import { STUDY_API } from '~/utils/study';
import { sendChange, studyChanged } from '~/utils/studyChanges';

/** Bringing cards from other apps, on the server (`/v1/user/study/imports`). */

const IMPORTS = `${STUDY_API}/imports`;
/** Asking twice for any of these does it once, so a bad connection does not end a long import. */
const REPEATED = { retry: 4, retryDelay: 1_500, timeout: 60_000 };

type OneImport = Promise<{ import: StudyImport }>;

export const importApi = {
  list: () => $fetch<{ imports: StudyImport[] }>(IMPORTS),
  one: (id: string): OneImport => $fetch(`${IMPORTS}/${id}`),
  start: (start: ImportStart, reader: number): OneImport =>
    $fetch(IMPORTS, { method: 'POST', body: { ...start, reader } }),
  /** `body` is written already (`chunkOf`). */
  send: (id: string, body: string): OneImport =>
    $fetch(`${IMPORTS}/${id}/cards`, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/json' },
      ...REPEATED,
    }),
  check: (id: string): OneImport => $fetch(`${IMPORTS}/${id}/check`, { method: 'POST', ...REPEATED }),
  apply: (id: string, wanted: { settings: boolean; media: boolean }): OneImport =>
    $fetch(`${IMPORTS}/${id}/apply`, { method: 'POST', body: wanted, ...REPEATED }),
  undo: (id: string): OneImport => sendChange(`${IMPORTS}/${id}/undo`, { method: 'POST' }),
  cancel: (id: string) => $fetch(`${IMPORTS}/${id}`, { method: 'DELETE' }),
};

const FIRST_WAIT_MS = 600;
const LONGEST_WAIT_MS = 3_000;

/** The server is working on it. */
export const isAtWork = (one: Pick<StudyImport, 'status'> | null): boolean =>
  one?.status === 'checking' || one?.status === 'applying';

/** How an import that the server is working on goes, each time that it is asked, until its end. Null is the end of one
 * that was given up somewhere else. */
export async function* importSteps(id: string, signal?: AbortSignal): AsyncGenerator<StudyImport | null> {
  let now: StudyImport | null | undefined;
  for (let wait = FIRST_WAIT_MS; now === undefined || isAtWork(now); wait = Math.min(wait * 1.3, LONGEST_WAIT_MS)) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    if (signal?.aborted) return;
    try {
      ({ import: now } = await importApi.one(id));
    } catch (error) {
      // It goes on without us when the connection fails.
      if (!isMissing(apiErrorStatus(error))) continue;
      now = null;
    }
    if (signal?.aborted) return;
    if (!isAtWork(now)) studyChanged();
    yield now;
  }
}

/** Takes back what an import brought. As it is after that, or null when it could not be done, which has been said. */
export async function undoImport({ id, source, kept }: StudyImport): Promise<StudyImport | null> {
  try {
    const { import: undone } = await importApi.undo(id);
    posthog.capture('study_import_undone', { source, kept: kept !== null });
    return undone;
  } catch (error) {
    // The deck that it took from their Anki cannot go back.
    const isStuck = kept !== null && apiErrorStatus(error) === 400;
    handleApiError('study:import-undo-failed', error, isStuck ? { toastKey: 'ankiDeck.keep.stuck' } : {});
    return null;
  }
}

const FILES = `${STUDY_API}/files`;
/** A few megabytes take their time on a slow connection. */
const SLOW = { ...REPEATED, timeout: 180_000 };

/** The pictures and sounds of the reader's own cards. */
export const ownFilesApi = {
  here: () => $fetch<OwnFilesHere>(FILES),
  missing: () => $fetch<{ files: MissingFile[] }>(`${FILES}/missing`),
  /** `body` is packed already (`packFiles`). Those sent twice are kept once. */
  send: (body: Blob) =>
    $fetch<{ saved: number; full: boolean }>(FILES, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/octet-stream' },
      ...SLOW,
    }),
  /** Stops waiting for the ones that never came. */
  forget: (reader: number) => $fetch<OwnFilesHere>(`${FILES}?missing=1`, { method: 'DELETE', body: { reader } }),
  remove: (reader: number) => $fetch<OwnFilesHere>(FILES, { method: 'DELETE', body: { reader } }),
};
