import { defineEventHandler, getRequestURL, type H3Event, setResponseHeaders, setResponseStatus } from 'h3';
import { readDeckFile, sendDeckFile } from '~~/server/utils/cardHostDeck';

/**
 * The pictures and sounds that the readers' own cards brought. They have this same address on the card host, where the
 * community designs run; the files of a synced deck are only there.
 */

/** Nobody can put a page on our domain with one of these, nor show it on theirs. */
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex',
};

function refuse(event: H3Event, status: number): string {
  setResponseStatus(event, status);
  setResponseHeaders(event, { ...HEADERS, 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' });
  return '';
}

export default defineEventHandler((event) => {
  const file = readDeckFile(getRequestURL(event).pathname);
  if (!file?.pass.startsWith('own.')) return refuse(event, 404);
  return sendDeckFile(event, useRuntimeConfig(event), file, HEADERS, refuse);
});
