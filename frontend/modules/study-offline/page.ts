import { defineEventHandler, getRequestHeader, getRequestURL } from 'h3';

/**
 * The review page as `worker.js` keeps it: empty, for the browser to draw, with no reader in it. Only a private page is
 * ever served so, which no cache shares, so nobody can leave an empty page for the others by asking for it.
 */
export default defineEventHandler((event) => {
  if (!getRequestHeader(event, 'x-nd-study-page')) return;
  if (/^\/[\w-]+\/study\/review$/.test(getRequestURL(event).pathname)) {
    event.context.nuxt = { ...event.context.nuxt, noSSR: true };
  }
});
