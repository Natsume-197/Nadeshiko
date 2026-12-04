import {
  buildKanjiIndexPath,
  KANJI_INDEX_GROUPINGS,
  type KanjiIndexGrouping,
  splitLocalePrefix,
  withLocalePrefix,
} from '~/utils/routes';

// The Learn lists keep one address per page, so crawlers see no duplicates (task 57):
// - the kanji index groups moved from `/kanji?by=grade&level=g3` (indexed in production) to `/kanji/grade/g3`;
// - the default level has only the bare address: `/kanji/jlpt/n5`, `/vocabulary/n5` and `/grammar/n5` go to
//   `/kanji`, `/vocabulary` and `/grammar`;
// - a vocabulary `page` that is not 2 or more is dropped.
// All 301, before the page renders. Other query parameters (`q`) stay.
export default defineEventHandler((event) => {
  const url = getRequestURL(event);
  const { localePrefix, localizedPath } = splitLocalePrefix(url.pathname);
  const path = localizedPath.replace(/\/+$/, '') || '/';
  const redirect = (target: string) => {
    const query = url.searchParams.toString();
    return sendRedirect(event, `${withLocalePrefix(localePrefix, target)}${query ? `?${query}` : ''}`, 301);
  };

  if (path === '/kanji' && (url.searchParams.has('by') || url.searchParams.has('level'))) {
    const by = url.searchParams.get('by') ?? 'jlpt';
    const level = url.searchParams.get('level');
    url.searchParams.delete('by');
    url.searchParams.delete('level');
    const grouping: KanjiIndexGrouping = (KANJI_INDEX_GROUPINGS as string[]).includes(by)
      ? (by as KanjiIndexGrouping)
      : 'jlpt';
    return redirect(level ? buildKanjiIndexPath(grouping, level) : buildKanjiIndexPath(grouping));
  }
  if (path === '/kanji/jlpt/n5') return redirect('/kanji');
  if (path === '/grammar/n5') return redirect('/grammar');

  if (path === '/vocabulary' || path.startsWith('/vocabulary/')) {
    const target = path === '/vocabulary/n5' ? '/vocabulary' : path;
    const page = url.searchParams.get('page');
    const badPage = page !== null && !(/^[1-9][0-9]*$/.test(page) && Number(page) >= 2);
    if (badPage) url.searchParams.delete('page');
    if (badPage || target !== localizedPath) return redirect(target);
  }
});
