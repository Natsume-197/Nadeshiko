import { finished, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { type H3Event, getRequestHeader, setResponseHeaders, setResponseStatus } from 'h3';
import { buildInternalBackendHeaders, type InternalBackendConfig, internalBackendUrl } from './internalBackend';

/**
 * The Anki deck that a reader reviews here has its files at `/d/<pass>/<name>`, all in one folder as in Anki, and so do
 * the cards they imported. The API has them and says what the pass opens. Nothing of them stays on this server.
 */

const DECK_FILE = /^\/d\/([\w.-]{1,64})\/([^/]+)$/;
/** What a card brings is never a page by itself: nobody can put one on our domain with a deck. */
const PAGES = new Set(['document', 'iframe', 'frame', 'object', 'embed', 'fencedframe']);
const ASKED_WITH = ['range', 'if-none-match', 'if-range'];
const ANSWERED_WITH = ['accept-ranges', 'content-range', 'etag', 'location'];
/** How long the API may take to begin: less than the proxy in front waits for us. */
const TIMEOUT_MS = 8_000;

export interface DeckFile {
  pass: string;
  name: string;
}

export function readDeckFile(pathname: string): DeckFile | null {
  const [, pass, name] = DECK_FILE.exec(pathname) ?? [];
  if (!pass || !name) return null;
  try {
    // A picture called "100%.png" is written so in the card, and Anki shows it.
    return { pass, name: decodeURIComponent(name.replace(/%(?![\da-f]{2})/gi, '%25')) };
  } catch {
    return null;
  }
}

/** The headers of these that there are. */
const present = (names: readonly string[], read: (name: string) => string | null | undefined) =>
  Object.fromEntries(names.map((name) => [name, read(name) ?? '']).filter(([, value]) => value));

/** Answers with a file of a deck. `headers` are the ones that keep what this host serves apart from the site. */
export async function sendDeckFile(
  event: H3Event,
  api: InternalBackendConfig,
  file: DeckFile,
  headers: Record<string, string>,
  refuse: (event: H3Event, status: number) => unknown,
): Promise<unknown> {
  if (PAGES.has(getRequestHeader(event, 'sec-fetch-dest') ?? '')) return refuse(event, 403);
  const asked = new AbortController();
  // Whoever asked for it may hang up halfway, or be gone already.
  finished(event.node.res, () => asked.abort());
  const late = setTimeout(() => asked.abort(), TIMEOUT_MS);
  const answer = await fetch(internalBackendUrl(api, '/internal/anki/file'), {
    method: 'POST',
    headers: buildInternalBackendHeaders(api, {
      'content-type': 'application/json',
      ...present(ASKED_WITH, (name) => getRequestHeader(event, name)),
    }),
    body: JSON.stringify(file),
    redirect: 'manual',
    signal: asked.signal,
  }).catch(() => null);
  clearTimeout(late);
  if (!answer) return refuse(event, 502);
  const { status, body } = answer;
  if (status >= 400 && status !== 416) {
    await body?.cancel();
    return refuse(event, status === 404 ? 404 : 502);
  }
  const hasFile = status === 200 || status === 206;

  setResponseStatus(event, status);
  setResponseHeaders(event, {
    ...headers,
    'Cache-Control': 'private, max-age=3600',
    // Where it is no page, this says nothing. For a browser that did not say what it wants it for, it is a download.
    'Content-Disposition': 'attachment',
    'Content-Type': answer.headers.get('x-file-type') ?? 'text/plain; charset=utf-8',
    ...present(hasFile ? [...ANSWERED_WITH, 'content-length'] : ANSWERED_WITH, (name) => answer.headers.get(name)),
  });
  if (!hasFile || !body || event.method === 'HEAD') {
    await body?.cancel();
    return '';
  }
  // Either end can hang up halfway. The other one is let go, and there is nobody to tell.
  await pipeline(Readable.fromWeb(body), event.node.res).catch(() => {});
}
