import type { AnkiConnectFailure } from '~/stores/anki';
import { type FileProblem, UnusableFileError } from '~/utils/studyImport/cards';

/** Why the Anki on this computer does not let us read it. */
export type AnkiRefusal = AnkiConnectFailure | 'browser' | 'key';

/** What the reader can do about it, as texts of `study.import.remedy`. For the rest there is the page of the connection. */
export const ANKI_REMEDIES: Readonly<Record<AnkiRefusal, readonly string[]>> = {
  unreachable: ['open', 'addon', 'permit'],
  browser: ['allow'],
  permission_denied: ['again', 'ignored'],
  key: ['noKey'],
  connect_error: ['profile', 'update'],
  http_error: [],
  blocked_by_csp: [],
  no_decks: [],
};

export const isRefusal = (problem: string): problem is AnkiRefusal => problem in ANKI_REMEDIES;

export class AnkiRefusedError extends Error {
  constructor(readonly refusal: AnkiRefusal) {
    super(`Anki cannot be read: ${refusal}`);
    this.name = 'AnkiRefusedError';
  }
}

/** What kept a file, or their Anki, from being read. */
export function whyNotRead(error: unknown): FileProblem | AnkiRefusal {
  if (error instanceof UnusableFileError) return error.problem;
  return error instanceof AnkiRefusedError ? error.refusal : 'connect_error';
}

/** Whether the reader told the browser that this site must not talk to the programs of their computer. */
export async function isBlockedByBrowser(): Promise<boolean> {
  try {
    const { state } = await navigator.permissions.query({ name: 'loopback-network' as PermissionName });
    return state === 'denied';
  } catch {
    // This browser does not ask for that.
    return false;
  }
}
