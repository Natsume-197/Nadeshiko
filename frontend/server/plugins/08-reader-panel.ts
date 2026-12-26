import { SUPPORTED_LOCALES } from '~/utils/i18n';
import { READER_PANEL_PATH, readerOrigin } from '#shared/utils/readerPanel';

/** Lets the reader's web, and nobody else, show the word panel in a frame. Every other page still refuses. */
export default defineNitroPlugin((nitroApp) => {
  const origin = readerOrigin(useRuntimeConfig().public.readerOrigin);
  if (!origin) return;
  nitroApp.hooks.hook('nuxt-security:routeRules', (rules) => {
    // Off altogether in local development: a partial policy here would switch it on for this page only.
    const headers = rules['/**']?.headers;
    const policy = headers ? headers.contentSecurityPolicy : undefined;
    for (const locale of SUPPORTED_LOCALES) {
      rules[`/${locale}${READER_PANEL_PATH}`] = {
        headers: {
          // The older header cannot name an origin; `frame-ancestors` is what decides.
          xFrameOptions: false,
          ...(policy && { contentSecurityPolicy: { 'frame-ancestors': [origin] } }),
        },
      };
    }
  });
});
