import { LOCALE_PREFERENCE_COOKIE_NAME } from '~/utils/i18n';
import { splitLocalePrefix, withLocalePrefix } from '~/utils/routes';
import { isSupportedLocale, resolveRootLocale } from '../utils/localeRouting';

// `/support` was the old supporters address and 404s. The page lives at `/supporters`.
// A locale already in the path is a permanent move. A bare `/support` follows the stored
// locale the same way the locale router does, so a preference can still change the target.
export default defineEventHandler((event) => {
  const url = getRequestURL(event);
  const { localePrefix, localizedPath } = splitLocalePrefix(url.pathname);
  const path = localizedPath.replace(/\/+$/, '') || '/';
  if (path !== '/support') return;

  const query = url.searchParams.toString();
  const suffix = query ? `?${query}` : '';
  if (localePrefix) {
    return sendRedirect(event, `${withLocalePrefix(localePrefix, '/supporters')}${suffix}`, 301);
  }

  const stored = getCookie(event, LOCALE_PREFERENCE_COOKIE_NAME);
  const status = isSupportedLocale(stored) ? 302 : 301;
  return sendRedirect(event, `/${resolveRootLocale(stored)}/supporters${suffix}`, status);
});
