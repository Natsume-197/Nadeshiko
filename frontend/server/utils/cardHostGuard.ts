import { type H3Event, getRequestHeader } from 'h3';

const GUARDED = /^\/(?:v1|api)(?:\/|$)/i;

/**
 * Whether a request for the site's data was made by a community card template. Their frame has no origin and their
 * policy lets them call nobody but their own host; this holds even if one of those ever failed.
 */
export function comesFromACard(event: H3Event, cardOrigin: string): boolean {
  if (!cardOrigin || !GUARDED.test(event.path)) return false;
  const origin = getRequestHeader(event, 'origin');
  const site = getRequestHeader(event, 'sec-fetch-site');
  if (origin === cardOrigin) return true;
  // How a page without an origin names itself. One of ours would too under a strict referrer policy.
  if (origin === 'null') return site !== 'same-origin';
  // Another host of ours, or any page that shows this data inside itself: a card's frame that went there on its own
  // would bring the reader's session. A visit is fine, like the ones Google and Discord send back at sign-in.
  const visit = getRequestHeader(event, 'sec-fetch-mode') === 'navigate';
  const place = getRequestHeader(event, 'sec-fetch-dest') ?? 'document';
  if (visit) return place !== 'document' && site !== 'same-origin';
  return site === 'same-site';
}
