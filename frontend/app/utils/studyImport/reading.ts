import type { ImportSource } from '@brigadasos/nadeshiko-shared/studyImport';
import type { AnkiChoice, AnkiOverview } from '~/utils/studyImport/anki';
import { type AskAnki, readLiveAnki } from '~/utils/studyImport/ankiLive';
import { chunkOf, type ReadCards, UnusableFileError } from '~/utils/studyImport/cards';
import { type FileWork, type ReadSummary, summaryOf } from '~/utils/studyImport/openFile';
import { liveFiles, type OwnFiles } from '~/utils/studyImport/ownFiles';
import type { WorkAnswer, WorkRequest } from '~/utils/studyImport/worker';

/** Another app's cards, on their way in: from a file or from the Anki open on this computer. */
export interface OtherApp extends Pick<FileWork, 'chunk'> {
  source: ImportSource;
  /** What to choose from. Everything comes when there is none. */
  overview: AnkiOverview | null;
  /** `progress` hears how much is read, from 0 to 1, when it can be known. */
  read: (choice: AnkiChoice | null, progress: (share: number) => void) => Promise<ReadSummary>;
  /** Its pictures and sounds, once its cards are not needed any more. Only Anki has any. */
  files: (() => OwnFiles) | null;
  close: () => void;
}

/** Works on a file away from the page, one thing at a time. */
function startWorker() {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  let last: Promise<unknown> = Promise.resolve();
  function ask<Name extends keyof FileWork>(what: Name, ...values: Parameters<FileWork[Name]>) {
    type Value = Awaited<ReturnType<FileWork[Name]>>;
    const answer = last.then(
      () =>
        new Promise<Value>((resolve, reject) => {
          worker.onmessage = ({ data }: MessageEvent<WorkAnswer>) =>
            'problem' in data ? reject(new UnusableFileError(data.problem)) : resolve(data.value as Value);
          // It did not even start, or it ran out of memory.
          worker.onerror = () => reject(new UnusableFileError('damaged'));
          worker.postMessage({ what, with: values } satisfies WorkRequest);
        }),
    );
    last = answer.catch(() => {});
    return answer;
  }
  const close = () => worker.terminate();
  const files: OwnFiles = {
    here: (missing) => ask('here', missing),
    pack: (missing, reader) => ask('pack', missing, reader),
    close,
  };
  return { ask, close, files };
}

export async function openFile(file: File, timeZone: string): Promise<OtherApp> {
  const { ask, close, files } = startWorker();
  try {
    const { source, overview } = await ask('open', file, timeZone);
    return {
      source,
      overview,
      read: (choice) => ask('read', choice),
      chunk: (from) => ask('chunk', from),
      files:
        source === 'anki'
          ? () => {
              void ask('keepFiles');
              return files;
            }
          : null,
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}

/** Only the pictures and sounds of a package from Anki, for cards that are here already. */
export async function openPackageFiles(file: File): Promise<OwnFiles> {
  const { ask, close, files } = startWorker();
  try {
    await ask('openFiles', file);
    return files;
  } catch (error) {
    close();
    throw error;
  }
}

export async function openLiveAnki(ask: AskAnki, timeZone: string): Promise<OtherApp> {
  const live = await readLiveAnki(ask, timeZone);
  let cards: ReadCards['cards'] = [];
  return {
    source: 'anki',
    overview: live.overview,
    async read(choice, progress) {
      const read = await live.read(choice ?? { decks: [], fields: {}, fresh: false }, (done, total) =>
        progress(done / total),
      );
      cards = read.cards;
      return summaryOf(read);
    },
    chunk: async (from) => chunkOf(cards, from),
    files: () => {
      cards = [];
      return liveFiles(ask);
    },
    close: () => {},
  };
}
