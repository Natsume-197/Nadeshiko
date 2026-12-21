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
export function mediaSetupReturn(back: unknown, context?: { path: string; title: string } | null) {
  if (typeof back !== 'string' || back.includes('\\')) return null;
  const path = back.split(/[?#]/, 1)[0] ?? '';
  const match = path.match(/^\/(?:[a-z]{2}(?:-[a-z]+)?\/)?media(?:\/([^/]+)(?:\/episodes\/(\d+))?)?\/?$/i);
  if (!match || match[1] === '.' || match[1] === '..') return null;
  const source: 'episode' | 'media' | 'catalog' = match[2] ? 'episode' : match[1] ? 'media' : 'catalog';
  let title = context?.path === back ? context.title.trim() : '';
  if (!title && match[1]) {
    // After a reload the display name is gone, but the tab still has the original slug.
    title = match[1].replaceAll('-', ' ');
    try {
      title = decodeURIComponent(title);
    } catch {
      // Keep the raw slug if it was not valid URI text.
    }
  }
  return { path: back, source, episode: match[2], title } as const;
}

/** Only carry a display name across this navigation. The actual destination comes from router history. */
export function vocabularyTitleContext() {
  return useState<{ path: string; title: string } | null>('vocabulary-title-context', () => null);
}

export function rememberVocabularyTitle(title?: string) {
  if (title) vocabularyTitleContext().value = { path: useRouter().currentRoute.value.fullPath, title };
}
