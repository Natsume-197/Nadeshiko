import type { PostHogConfig } from 'posthog-js';
import { withoutOpenBook } from './withoutOpenBook';

/** Files of the readers' own cards, on the site or on the card host. */
const OWN_FILES = /^https?:\/\/[^/]+\/d\//;

/**
 * What PostHog's session replay leaves out: the books of a reader, and which one is open. Of the requests of a page, none
 * for the files of a reader's own cards: their address is all it takes to open them, and their names can be the words
 * that the reader studies.
 */
export const sessionReplayOptions: PostHogConfig['session_recording'] = {
  blockSelector: '[data-nanahoshi]',
  // The tab has the name of the open book.
  maskTextSelector: 'head > title',
  maskCapturedNetworkRequestFn: (request) => (OWN_FILES.test(request.name ?? '') ? null : withoutOpenBook(request)),
  // With a function of ours, PostHog no longer takes passwords out of the bodies.
  recordBody: false,
};
