import { decompress } from 'fzstd';
import initSqlJs from 'sql.js';
import wasm from 'sql.js/dist/sql-wasm-browser.wasm?url';
import type { FileProblem } from '~/utils/studyImport/cards';
import { type FileWork, fileWork, problemOf } from '~/utils/studyImport/openFile';

/** Reads the files away from the page, which goes on answering meanwhile. */

export interface WorkRequest {
  what: keyof FileWork;
  with: unknown[];
}
export type WorkAnswer = { value: unknown } | { problem: FileProblem };

const work = fileWork(async () => ({ SQL: await initSqlJs({ locateFile: () => wasm }), unzstd: decompress }));

addEventListener('message', async ({ data }: MessageEvent<WorkRequest>) => {
  const run = work[data.what] as (...values: unknown[]) => Promise<unknown>;
  const answer: WorkAnswer = await run(...data.with).then(
    (value) => ({ value }),
    (error) => ({ problem: problemOf(error) }),
  );
  postMessage(answer);
});
