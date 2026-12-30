import {
  LOOK_FILE,
  MAX_OWN_FILE_BYTES,
  type MissingFile,
  OWN_BATCH_BYTES,
  OWN_BATCH_FILES,
  OWN_FILES,
  type SentFiles,
} from '@brigadasos/nadeshiko-shared/studyImport';
import { isPictureName } from '@brigadasos/nadeshiko-shared/ankiScenes';
import { smallSound } from '@brigadasos/nadeshiko-shared/smallSound';
import type { AnkiMedia } from '~/utils/ankiFile';
import type { AskAnki } from '~/utils/studyImport/ankiLive';
import { smallPicture } from '~/utils/studyImport/smallPicture';

/** The pictures and sounds of the reader's cards, on their way from a file or from the Anki open on this computer. */

export interface PackedFiles {
  count: number;
  body: Blob | null;
}

export interface OwnFiles {
  /** Which of these it has. */
  here: (missing: MissingFile[]) => Promise<MissingFile[]>;
  /** The body of a request with the first ones, if there is anything to send, and how many it takes care of. */
  pack: (files: MissingFile[], reader: number) => Promise<PackedFiles>;
  close: () => void;
}

/** A file as light as its card allows. What a template brings by itself stays as it is: its design may go by its size. */
async function lighter(file: number, name: string, whole: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const isOfLook = file === LOOK_FILE;
  if (isOfLook && name.startsWith('_')) return whole;
  return (isOfLook ? isPictureName(name) : OWN_FILES[file] === 'picture') ? smallPicture(whole) : smallSound(whole);
}

/** What one request can carry at most: the largest file always fits. */
const FULL_REQUEST = MAX_OWN_FILE_BYTES;

/** `read` gives a file, or nothing when it is not the one the card had. */
async function packFiles(
  files: MissingFile[],
  reader: number,
  read: (name: string, size: number) => Promise<Uint8Array<ArrayBuffer> | null>,
): Promise<PackedFiles> {
  const sent: SentFiles['files'] = [];
  const contents: Uint8Array<ArrayBuffer>[] = [];
  let [count, bytes] = [0, 0];
  for (const [card, file, name, size] of files.slice(0, OWN_BATCH_FILES)) {
    const whole = await read(name, size);
    const content = whole && (await lighter(file, name, whole));
    // One that cannot be used goes empty, for the card to stop waiting for it.
    const useful = content && content.length <= MAX_OWN_FILE_BYTES ? content : new Uint8Array();
    if (bytes + useful.length > FULL_REQUEST) break;
    count += 1;
    if (!content) continue;
    sent.push([card, file, useful.length]);
    contents.push(useful);
    bytes += useful.length;
    if (bytes >= OWN_BATCH_BYTES) break;
  }
  const line = JSON.stringify({ reader, files: sent } satisfies SentFiles);
  return { count, body: sent.length > 0 ? new Blob([line, '\n', ...contents]) : null };
}

const isSame = (size: number, wanted: number) => wanted === 0 || size === wanted;

/** Those of a package that Anki saved. */
export function packageFiles(media: AnkiMedia): Omit<OwnFiles, 'close'> {
  return {
    here: async (missing) =>
      missing.filter(([, , name, size]) => {
        const file = media.get(name);
        return file !== undefined && isSame(file.size, size);
      }),
    pack: (files, reader) =>
      packFiles(files, reader, async (name) => {
        try {
          return (await media.get(name)?.read()) ?? null;
        } catch (error) {
          // The browser cannot read the package any more: it was moved or changed. Anything else is only this file.
          if (error instanceof DOMException) throw error;
          return new Uint8Array();
        }
      }),
  };
}

async function liveFile(ask: AskAnki, filename: string): Promise<Uint8Array<ArrayBuffer> | null> {
  const base64 = await ask('retrieveMediaFile', { filename });
  return typeof base64 === 'string' ? Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0)) : null;
}

/** Those of the Anki open on this computer, which does not say how much each one weighs. */
export async function liveMedia(ask: AskAnki): Promise<AnkiMedia> {
  const names = await ask('getMediaFilesNames', { pattern: '*' });
  const read = (name: string) => async () => (await liveFile(ask, name)) ?? new Uint8Array();
  return new Map(
    (Array.isArray(names) ? names.map(String) : []).map((name) => [
      name.normalize('NFC'),
      { size: 0, read: read(name) },
    ]),
  );
}

export function liveFiles(ask: AskAnki): OwnFiles {
  return {
    async here(missing) {
      const there = await liveMedia(ask);
      return missing.filter(([, , name]) => there.has(name));
    },
    pack: (files, reader) =>
      packFiles(files, reader, async (name, size) => {
        const content = await liveFile(ask, name);
        return content && isSame(content.length, size) ? content : null;
      }),
    close: () => {},
  };
}
