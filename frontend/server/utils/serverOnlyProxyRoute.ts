import { serverOnlyRoutes } from './generated/serverOnlyRoutes';
import { createPublicRouteMatcher } from '#shared/utils/backendSdk';

// Match Express's case-insensitive, optional-trailing-slash and HEAD-to-GET routing before adding the internal secret.
// Keep normalization separate from the public allowlist: widening that matcher grants privileges.
export function normalizeExpressPath(pathname: string): string {
  const withoutTrailingSlashes = pathname.replace(/\/+$/, '');
  return (withoutTrailingSlashes || '/').toLowerCase();
}

const matchesServerOnlyRoute = createPublicRouteMatcher(
  [
    ...serverOnlyRoutes,
    { method: 'GET', path: '/v1/media/{publicId}/reference-insights' },
    { method: 'GET', path: '/v1/media/{publicId}/grammar-insights' },
    { method: 'GET', path: '/v1/media/segments/{publicId}/grammar' },
    { method: 'GET', path: '/v1/media/{publicId}/similar' },
    { method: 'GET', path: '/v1/dictionary/kanji/{character}/sentences' },
  ].map((route) => ({
    ...route,
    path: normalizeExpressPath(route.path),
  })),
);

export function isServerOnlyProxyRoute(method: string, pathname: string): boolean {
  // Express's GET routes answer HEAD unless a dedicated HEAD route exists.
  const expressMethod = method.toUpperCase() === 'HEAD' ? 'GET' : method;
  return matchesServerOnlyRoute(expressMethod, normalizeExpressPath(pathname));
}
