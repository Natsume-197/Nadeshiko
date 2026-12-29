// Community card templates and the readers' own Anki cards run on a host of their own (cards.nadeshiko.co). The same
// server answers it: this handler goes first and keeps the two apart. Without NUXT_PUBLIC_CARD_ORIGIN, readers are only
// offered our own card.

import { resolve } from 'node:path';
import { cardHostHandler } from '~~/server/utils/cardHost';
import { prependRequestHandler } from '~~/server/utils/prependRequestHandler';

// Relative to the working directory: the project in development, the image's /app in production.
const CARDS_FOLDER = 'cards';

export default defineNitroPlugin((nitroApp) => {
  const config = useRuntimeConfig();
  const { cardOrigin } = config.public;
  if (!cardOrigin) return;
  const address = new URL(cardOrigin);

  // The site's own policy has to let it show that frame, read the templates and play the sounds of a deck.
  nitroApp.hooks.hook('nuxt-security:routeRules', (rules) => {
    const { headers } = rules['/**'] ?? {};
    const { contentSecurityPolicy: policy } = headers || {};
    if (!policy) return;
    for (const directive of ['frame-src', 'connect-src', 'media-src'] as const) {
      policy[directive] = [...((policy[directive] as string[] | undefined) ?? []), address.origin];
    }
  });

  prependRequestHandler(nitroApp, cardHostHandler(address, resolve(process.cwd(), CARDS_FOLDER), config), 'card host');
});
