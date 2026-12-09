import { LOCALE_PREFERENCE_COOKIE_NAME } from '~/utils/i18n';
import { splitLocalePrefix, withLocalePrefix } from '~/utils/routes';
import { isSupportedLocale, resolveRootLocale } from '../utils/localeRouting';

// The paid plan's page lives at `/plus`. `/supporters` (until 2026-12-08) and the older `/support` move there.
// A locale already in the path is a permanent move. A bare address follows the stored locale the same way
// the locale router does, so a preference can still change the target.
const OLD_PATHS = new Set(['/support', '/supporters']);

export default defineEventHandler((event) => {
  const url = getRequestURL(event);
  const { localePrefix, localizedPath } = splitLocalePrefix(url.pathname);
  const path = localizedPath.replace(/\/+$/, '') || '/';
  if (!OLD_PATHS.has(path)) return;

  const query = url.searchParams.toString();
  const suffix = query ? `?${query}` : '';
  if (localePrefix) {
    return sendRedirect(event, `${withLocalePrefix(localePrefix, '/plus')}${suffix}`, 301);
  }

  const stored = getCookie(event, LOCALE_PREFERENCE_COOKIE_NAME);
  const status = isSupportedLocale(stored) ? 302 : 301;
  return sendRedirect(event, `/${resolveRootLocale(stored)}/plus${suffix}`, status);
});
