import { OWN_BATCH_FILES, type MissingFile, type OwnFilesHere } from '@brigadasos/nadeshiko-shared/studyImport';
import { apiErrorStatus, handleApiError, isMissing } from '~/utils/apiError';
import { posthog } from '~/utils/posthogClient';
import { importApi, ownFilesApi } from '~/utils/studyImport/api';
import { type AnkiRefusal, AnkiRefusedError } from '~/utils/studyImport/ankiRefusal';
import type { OwnFiles } from '~/utils/studyImport/ownFiles';

/**
 * Why they stopped coming: there is no room for more, the connection or the file was lost, it was another file, or their
 * Anki does not let us read it.
 */
export type FilesProblem = 'full' | 'lost' | 'other' | AnkiRefusal;

const FIRST_WAIT_MS = 1_000;
const LONGEST_WAIT_MS = 15_000;

/** Where the files of an import are, until the reader says whether they want them. */
let held: { files: OwnFiles; id: string } | null = null;
/** Stops the ones on their way. */
let coming: AbortController | null = null;

/**
 * The pictures and sounds that the reader's own cards had in Anki. They come once the cards are here, and go on coming
 * while the reader does something else, as long as the tab is open.
 */
export function useStudyFiles() {
  const account = userStore();
  const offline = useOfflineStudy();

  /** What the reader has here. */
  const here = useState<OwnFilesHere | null>('nd-study-files', () => null);
  /** How many have come, and of how many: not known while their cards are still coming. */
  const sending = useState<{ done: number; total: number | null } | null>('nd-study-files-sending', () => null);
  const problem = useState<FilesProblem | null>('nd-study-files-problem', () => null);

  const reader = () => Number(account.userId);

  async function load(): Promise<void> {
    const id = account.userId;
    if (!id) return;
    try {
      const now = await ownFilesApi.here();
      if (account.userId === id) here.value = now;
    } catch (error) {
      handleApiError('study:files-failed', error, { toastKey: false });
    }
  }

  function stop(): void {
    coming?.abort();
    coming = null;
    sending.value = null;
  }

  /** Waits for the cards of an import. False when it was given up. */
  async function untilDone(id: string, signal: AbortSignal): Promise<boolean> {
    for (let wait = FIRST_WAIT_MS; ; wait = Math.min(wait * 1.3, LONGEST_WAIT_MS)) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      signal.throwIfAborted();
      try {
        const { import: one } = await importApi.one(id);
        if (one.status === 'done') return true;
        // One that failed can still go on.
        if (one.status !== 'applying' && one.status !== 'failed') return false;
      } catch (error) {
        if (isMissing(apiErrorStatus(error))) return false;
      }
    }
  }

  /** Sends the files that the cards are waiting for, and lets go of `from`. */
  async function send(from: OwnFiles, id?: string): Promise<void> {
    stop();
    coming = new AbortController();
    const { signal } = coming;
    const owner = reader();
    problem.value = null;
    sending.value = { done: 0, total: null };
    window.addEventListener('beforeunload', (event) => event.preventDefault(), { signal });
    /** How many cards wait for a file that is not in this one. */
    let others = 0;
    const wanted = async () => {
      const { files } = await ownFilesApi.missing();
      const found = await from.here(files);
      others = files.length - found.length;
      return found;
    };
    /** The next ones get ready while the others are on their way. */
    const prepare = (files: MissingFile[]) => {
      const packed = from.pack(files.slice(0, OWN_BATCH_FILES), owner);
      packed.catch(() => {});
      return packed;
    };
    try {
      if (id && !(await untilDone(id, signal))) return;
      let left = await wanted();
      signal.throwIfAborted();
      const total = left.length;
      if (total === 0 && !id) problem.value = 'other';
      let next = prepare(left);
      while (left.length > 0) {
        sending.value = { done: total - left.length, total };
        const { count, body } = await next;
        signal.throwIfAborted();
        let rest = left.slice(count);
        next = prepare(rest);
        if (body) {
          const { saved, full } = await ownFilesApi.send(body);
          signal.throwIfAborted();
          if (full) {
            problem.value = 'full';
            return;
          }
          if (saved === 0) {
            // Nobody was waiting for them: they came some other way, or their cards are gone.
            rest = await wanted();
            signal.throwIfAborted();
            if (rest.length >= left.length) throw new Error('The files of the cards are not kept');
            next = prepare(rest);
          }
        }
        left = rest;
      }
      if (others === 0) {
        // For the page to say so before it goes.
        sending.value = { done: total, total };
        await nextTick();
      }
      posthog.capture('study_files_brought', { files: total });
    } catch (error) {
      if (signal.aborted) return;
      problem.value = 'lost';
      handleApiError('study:files-lost', error, { toastKey: false });
    } finally {
      from.close();
      if (!signal.aborted) {
        stop();
        void load();
        // The cards kept in this device have to know of them.
        void offline.refresh();
      }
    }
  }

  function drop(): void {
    held?.files.close();
    held = null;
  }
  /** Keeps the files of an import at hand, for when the reader says. */
  function hold(files: OwnFiles, id: string): void {
    drop();
    held = { files, id };
  }
  /** Brings those of an import, once its cards are here. */
  function bring(id: string): void {
    if (held?.id !== id) return;
    const { files } = held;
    held = null;
    void send(files, id);
  }

  /** Brings the ones that never came, from the file that the reader chooses again or from their open Anki. */
  async function finish(open: () => Promise<OwnFiles>): Promise<void> {
    problem.value = null;
    let files: OwnFiles;
    try {
      files = await open();
    } catch (error) {
      problem.value = error instanceof AnkiRefusedError ? error.refusal : 'other';
      return;
    }
    await send(files);
  }

  async function change(give: (reader: number) => Promise<OwnFilesHere>): Promise<boolean> {
    stop();
    problem.value = null;
    try {
      here.value = await give(reader());
      return true;
    } catch (error) {
      handleApiError('study:files-failed', error);
      return false;
    }
  }
  /** Leaves the ones that never came. */
  const forget = () => change(ownFilesApi.forget);
  /** Deletes all of them: the cards stay, with scenes of ours. */
  async function remove(): Promise<void> {
    if (!(await change(ownFilesApi.remove))) return;
    posthog.capture('study_files_deleted');
    void offline.refresh();
  }

  watch(
    () => account.userId,
    () => {
      stop();
      drop();
      here.value = null;
      problem.value = null;
    },
  );

  return { here, sending, problem, load, stop, hold, drop, bring, finish, forget, remove };
}
