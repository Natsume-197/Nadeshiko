/** Only keep real, internal search routes. Never take a redirect URL from the query string. */
export function ankiSearchReturn(route: { path: string; fullPath: string }, fallback: string): string {
  if (!route.path.startsWith('/') || route.path.startsWith('//') || route.path.includes('\\')) return fallback;
  if (/^\/(?:[a-z]{2}(?:-[a-z]+)?\/)?(?:search(?:\/[^/]*)?|media\/[^/]+\/sentences)\/?$/i.test(route.path)) {
    return route.fullPath;
  }
  const media = route.path.match(/^(\/(?:[a-z]{2}(?:-[a-z]+)?\/)?media\/[^/]+)(?:\/episodes\/(\d+))?\/?$/i);
  if (media) return media[1] + '/sentences' + (media[2] ? '?episode=' + media[2] : '');
  return fallback;
}

/** A setup link returns to its own page, unlike an export suggestion which opens sentences.
 * Read the preceding Vue Router entry once, before switching vocabulary tabs. */
export function mediaSetupReturn(back: unknown) {
  if (typeof back !== 'string' || back.includes('\\')) return null;
  const path = back.split(/[?#]/, 1)[0] ?? '';
  const match = path.match(/^\/(?:[a-z]{2}(?:-[a-z]+)?\/)?media(?:\/([^/]+)(?:\/episodes\/(\d+))?)?\/?$/i);
  if (!match || match[1] === '.' || match[1] === '..') return null;
  const source: 'episode' | 'media' | 'catalog' = match[2] ? 'episode' : match[1] ? 'media' : 'catalog';
  return { path: back, source, episode: match[2] } as const;
}
