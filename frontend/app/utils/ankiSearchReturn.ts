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
