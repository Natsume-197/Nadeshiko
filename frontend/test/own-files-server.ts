import {
  MAX_OWN_FILES_BYTES,
  type MissingFile,
  type OwnFilesHere,
  type SentFiles,
} from '@brigadasos/nadeshiko-shared/studyImport';
import type { Answer } from './fetch-from';

/** The pictures and sounds of the reader's own cards on the server, in memory: those that came and those missing. */
export function ownFilesServer(missing: MissingFile[] = []) {
  const server = {
    missing: [...missing],
    /** The bytes of each one that came, by its card and which of its files it is. */
    kept: new Map<string, number>(),
    /** How many each request brought. */
    requests: [] as number[],
    limit: MAX_OWN_FILES_BYTES,
    /** To replace: the status a request fails with, if it has to. */
    fails: (_method: string, _path: string): number | undefined => undefined,

    async answer(method: string, path: string, body?: unknown): Promise<Answer | null> {
      const [, step] = /\/study\/files(\/missing|\?missing=1)?$/.exec(path) ?? [null, null];
      if (step === null) return null;
      const failure = server.fails(method, path);
      if (failure) return { status: failure };
      const bytes = () => [...server.kept.values()].reduce((sum, size) => sum + size, 0);
      if (step === '/missing') return { status: 200, body: { files: [...server.missing] } };
      if (method === 'DELETE') {
        server.missing = [];
        if (!step) server.kept.clear();
      }
      if (method !== 'POST') {
        const { kept, limit, missing: left } = server;
        const here: OwnFilesHere = { files: kept.size, bytes: bytes(), limit, missing: left.length };
        return { status: 200, body: here };
      }
      const sent = await (body as Blob).text();
      const { files } = JSON.parse(sent.slice(0, sent.indexOf('\n'))) as SentFiles;
      server.requests.push(files.length);
      let [saved, full] = [0, false];
      for (const [card, file, size] of files) {
        const at = server.missing.findIndex((one) => one[0] === card && one[1] === file);
        if (at < 0) continue;
        if (bytes() + size > server.limit) {
          full = true;
          continue;
        }
        server.missing.splice(at, 1);
        if (size === 0) continue;
        server.kept.set(`${card}:${file}`, size);
        saved += 1;
      }
      return { status: 200, body: { saved, full } };
    },
  };
  return server;
}
