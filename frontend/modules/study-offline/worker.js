/**
 * Opens the study pages without a connection. It is registered on the devices whose reader asked for it, and only for
 * /<language>/study: the rest of the site never goes through here. It keeps the review page as the server gives it to
 * anybody, with no reader in it, and the files it needs. The cards are not its business: the page reads those itself
 * (app/utils/studyOffline.ts).
 *
 * `index.ts` fills in PAGE when the site is built, so every deploy brings a new one, with its own cache.
 */
const { build, files, texts } = PAGE;

const HOME = new URL(self.registration.scope).pathname;
const REVIEW = `${HOME}/review`;
const LANGUAGE = HOME.split('/')[1];
const CACHES = `nd-study-page:${LANGUAGE}:`;
const CACHE = CACHES + build;
/** Where the page leaves its <html> as it was the last time, with its colours (`keepLook`). */
const LOOK = '/nd-study-look';
/** The longest a page waits for the server before it opens from here. */
const PATIENCE_MS = 4_000;

self.addEventListener('install', (event) => {
  event.waitUntil(keep());
});
self.addEventListener('activate', (event) => {
  event.waitUntil(takeOver());
});
self.addEventListener('fetch', (event) => {
  const { method, mode, url } = event.request;
  const { origin, pathname } = new URL(url);
  if (method !== 'GET' || origin !== self.location.origin) return;
  if (mode === 'navigate') event.respondWith(openPage(event, pathname));
  else if (files.includes(pathname) || texts[LANGUAGE] === pathname) event.respondWith(openFile(event.request));
});

async function keep() {
  const cache = await caches.open(CACHE);
  // Empty and without a reader: see `page.ts`.
  const page = await fetch(REVIEW, { credentials: 'omit', cache: 'no-store', headers: { 'x-nd-study-page': '1' } });
  const html = await page.text();
  // In the middle of a deploy it can be the page of another build, which asks for other files.
  if (!page.ok || !html.includes(build)) throw new Error('Not the page of this build');
  // Without the style sheet of the web font, which is on another site and would hold the page up on a bad connection,
  // nor the files of other pages, which the browser would go and look for.
  const alone = html.replace(/<link [^>]*rel="(prefetch"|stylesheet" href="https:)[^>]*>/g, '');
  const headers = new Headers(page.headers);
  for (const name of ['content-encoding', 'content-length']) headers.delete(name);
  await Promise.all([cache.put(REVIEW, new Response(alone, { headers })), cache.addAll([...files, texts[LANGUAGE]])]);
}

async function takeOver() {
  for (const name of await caches.keys()) {
    if (name.startsWith(CACHES) && name !== CACHE) await caches.delete(name);
  }
  // The request goes out while this wakes up.
  await self.registration.navigationPreload?.enable();
}

async function openPage(event, pathname) {
  try {
    const page = await Promise.race([
      Promise.resolve(event.preloadResponse).then((early) => early ?? fetch(event.request)),
      new Promise((_, reject) => setTimeout(reject, PATIENCE_MS)),
    ]);
    // Some browsers do not fail when the server is out of reach: they answer with an error.
    if (page.type !== 'error' && (page.status < 502 || page.status > 504)) return page;
  } catch {
    // Out of reach.
  }
  // The page draws itself in the browser, whichever of the two it is.
  if (pathname !== HOME && pathname !== REVIEW) return Response.redirect(self.registration.scope);
  const kept = await (await caches.open(CACHE)).match(REVIEW);
  if (!kept) return Response.error();
  const look = await (await caches.match(LOOK))?.text();
  // The mark tells the page that the server did not answer, so that it does not wait for it again (`patienceFor`).
  const html = (await kept.text()).replace(/<html[^>]*>/, (tag) => (look ?? tag).replace('<html', '<html data-kept'));
  return new Response(html, { headers: kept.headers });
}

async function openFile(request) {
  const kept = await (await caches.open(CACHE)).match(request, { ignoreVary: true });
  return kept ?? fetch(request);
}
