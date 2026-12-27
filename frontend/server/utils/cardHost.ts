import { createReadStream } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { finished } from 'node:stream';
import {
  type H3Event,
  defineEventHandler,
  getRequestHeader,
  sendStream,
  setResponseHeaders,
  setResponseStatus,
} from 'h3';
import { CARD_TEMPLATE_IDS, cardTemplatePath } from '#shared/utils/cardTemplates';
import { logger } from '~~/server/utils/logger';
import { readDeckFile, sendDeckFile } from './cardHostDeck';
import type { InternalBackendConfig } from './internalBackend';

/**
 * The host that draws community card templates, and the cards of the readers' own Anki decks. Each one is a program
 * somebody else wrote, so it runs away from the site: in a frame without an origin, on a host that answers nothing but
 * these files.
 */

const CDN_ORIGIN = 'https://cdn.nadeshiko.co';

const TYPES: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.tar': 'application/x-tar',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

/**
 * `sandbox` takes the origin away even from a file opened on its own, so nothing here can touch a cookie. The rest
 * lets a template use what it came with and our pictures and sound, and nothing else. The host goes by its name:
 * Safari does not count a worker of a page without an origin as `'self'`.
 */
const contentPolicy = (origin: string) =>
  [
    'sandbox allow-scripts',
    "default-src 'none'",
    `script-src ${origin} 'unsafe-inline' 'unsafe-eval' blob:`,
    `style-src ${origin} 'unsafe-inline'`,
    `img-src ${origin} data: blob: ${CDN_ORIGIN}`,
    `font-src ${origin} data:`,
    `media-src ${origin} data: blob: ${CDN_ORIGIN}`,
    `connect-src ${origin}`,
    `worker-src ${origin} blob:`,
    `base-uri ${origin}`,
    "form-action 'none'",
  ].join('; ');

const headersFor = (origin: string) => ({
  'Content-Security-Policy': contentPolicy(origin),
  // A page without an origin has to ask for its own fonts, modules and data as if they were somebody else's.
  'Access-Control-Allow-Origin': '*',
  // For `app/utils/imitatedPhone.ts`.
  'Access-Control-Expose-Headers': 'Content-Security-Policy',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex',
});

const FOREVER = 'public, max-age=31536000, immutable';
const CHECK_FIRST = 'no-cache';

/** The page that draws the cards, in one piece: its browser may have to load it on every visit. */
export async function readCardPage(folder: string): Promise<string> {
  const [page, script, occlusion, styles] = await Promise.all(
    ['card.html', 'card.js', 'occlusion.js', 'anki.css'].map((name) => readFile(join(folder, 'page', name), 'utf8')),
  );
  return (page as string)
    .replace('<script src="card.js"></script>', () => `<script>${script}</script>`)
    .replace('<script src="occlusion.js"></script>', () => `<script>${occlusion}</script>`)
    .replace('<link rel="stylesheet" href="anki.css" />', () => `<style>${styles}</style>`);
}

/** A file's path, or null for anything outside the downloaded folders. */
export function cardFile(folder: string, pathname: string): string | null {
  if (!/^\/t\/[\w./-]+$/.test(pathname)) return null;
  const root = resolve(folder, 'files');
  const file = resolve(root, `.${pathname}`);
  return file.startsWith(root + sep) && extname(file) in TYPES ? file : null;
}

const PAGE = /^\/(?:t\/[a-z]+\/[\d.-]+|d\/[\w.-]+)\/card\.html$/;
/** What the page adds to a community template, and a reader's own one does without. */
const NO_ADDITIONS = /^\/d\/[\w.-]+\/site\.css$/;

/**
 * Anki keeps every file in one folder at the root, and some templates look for theirs there. By address at the root,
 * where each file really is.
 */
export async function readRootFiles(folder: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const id of CARD_TEMPLATE_IDS) {
    const path = cardTemplatePath(id);
    for (const name of await readdir(join(folder, 'files', path))) {
      if (name.startsWith('_')) files.set(`/${name}`, path + name);
    }
  }
  return files;
}

/** Answers every request to the card host, and none to the site's. `folder` has `page/` and the downloaded `files/`; the
 * files of the readers' decks come from the `api`. */
export function cardHostHandler(
  { origin, host }: Pick<URL, 'origin' | 'host'>,
  folder: string,
  api: InternalBackendConfig,
) {
  const headers = headersFor(origin);
  const refuse = (event: H3Event, status: number) => {
    setResponseStatus(event, status);
    setResponseHeaders(event, { ...headers, 'Cache-Control': 'no-store', 'Content-Type': TYPES['.txt'] as string });
    return '';
  };
  const loading = Promise.all([readCardPage(folder), readRootFiles(folder)]);
  // Reported here, once; every request then finds the host closed.
  loading.catch((error: unknown) => {
    logger.error({ err: error, folder }, 'card host: files missing, run `npm run cards:fetch`');
  });
  return defineEventHandler(async (event) => {
    if (getRequestHeader(event, 'host')?.toLowerCase() !== host) return;
    const loaded = await loading.catch(() => null);
    if (!loaded) return refuse(event, 503);
    const [page, rootFiles] = loaded;

    const { method } = event;
    if (method === 'OPTIONS') {
      setResponseStatus(event, 204);
      setResponseHeaders(event, {
        ...headers,
        'Access-Control-Allow-Methods': 'GET, HEAD',
        'Access-Control-Allow-Headers': 'Range, Cache-Control, Pragma',
        'Access-Control-Max-Age': 86400,
      });
      return '';
    }
    if (method !== 'GET' && method !== 'HEAD') return refuse(event, 405);

    const pathname = event.path.split('?')[0] ?? '/';
    if (pathname === '/robots.txt') {
      setResponseHeaders(event, { ...headers, 'Cache-Control': CHECK_FIRST, 'Content-Type': TYPES['.txt'] as string });
      return 'User-agent: *\nDisallow: /\n';
    }
    if (PAGE.test(pathname)) {
      setResponseHeaders(event, { ...headers, 'Cache-Control': CHECK_FIRST, 'Content-Type': TYPES['.html'] as string });
      return page;
    }
    if (NO_ADDITIONS.test(pathname)) {
      setResponseHeaders(event, { ...headers, 'Cache-Control': FOREVER, 'Content-Type': TYPES['.css'] as string });
      return '';
    }
    // As it was asked for: in `event.path` the `?` of a name would already look like the end of it.
    const deckFile = readDeckFile(event.node.req.url?.split('?')[0] ?? '');
    if (deckFile) return sendDeckFile(event, api, deckFile, headers, refuse);

    const moved = rootFiles.get(pathname);
    if (moved) {
      setResponseStatus(event, 302);
      setResponseHeaders(event, { ...headers, 'Cache-Control': 'public, max-age=300', Location: moved });
      return '';
    }

    const file = cardFile(folder, pathname);
    const info = file ? await stat(file).catch(() => null) : null;
    if (!file || !info?.isFile()) return refuse(event, 404);
    // Kiku reads a few KB out of an archive of 2.7 MB.
    const range = /^bytes=(\d+)-(\d+)$/.exec(getRequestHeader(event, 'range') ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = range ? Math.min(Number(range[2]), info.size - 1) : info.size - 1;
    if (range && start > end) return refuse(event, 416);
    if (range) {
      setResponseStatus(event, 206);
      setResponseHeaders(event, { 'Content-Range': `bytes ${start}-${end}/${info.size}` });
    }
    setResponseHeaders(event, {
      ...headers,
      'Accept-Ranges': 'bytes',
      'Cache-Control': FOREVER,
      'Content-Type': TYPES[extname(file)] as string,
      'Content-Length': end - start + 1,
    });
    if (method === 'HEAD' || info.size === 0) return '';
    const stream = createReadStream(file, { start, end });
    // Whoever asked for it may hang up halfway, or be gone already. h3 would leave the file open for good.
    finished(event.node.res, () => stream.destroy());
    return sendStream(event, stream);
  });
}
