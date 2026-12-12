import { splitLocalePrefix } from '~/utils/routes';

// Only allow known destinations. Old links and post-login navigation use the same mapping.
const destinations = new Map([
  ['/mining/vocabulary', '/user/vocabulary'],
  ['/mining/leeches', '/user/leeches'],
  ['/mining/dictionaries', '/user/dictionaries'],
  ['/mining/anki', '/user/sync'],
  ['/mining/preferences', '/user/mining-preferences'],
]);

export function miningSettingsPath(path: string) {
  const { localizedPath } = splitLocalePrefix(path);
  return destinations.get(localizedPath.replace(/\/+$/, '')) ?? '/user/vocabulary';
}
