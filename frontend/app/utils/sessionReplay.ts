import type { PostHogConfig } from 'posthog-js';

/** What PostHog's session replay leaves out: the books of whoever reads. */
export const sessionReplayOptions: PostHogConfig['session_recording'] = {
  blockSelector: '[data-nanahoshi]',
  // The tab has the name of the open one.
  maskTextSelector: 'head > title',
};
