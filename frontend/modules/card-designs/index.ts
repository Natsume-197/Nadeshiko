import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { defineNuxtModule, useLogger } from '@nuxt/kit';
import { CARD_TEMPLATE_IDS, cardTemplatePath } from '../../shared/utils/cardTemplates';

/**
 * The community card designs in development, with nothing to remember: it downloads the ones that are missing and gives
 * them an address. The image does both on its own (`frontend/Dockerfile`, `config/deploy.*.yml`). Without a connection
 * the site starts all the same, with only our own design.
 */

const VARIABLE = 'NUXT_PUBLIC_CARD_ORIGIN';
/** Nothing opens until they are here, so a slow connection does not get to hold the site for longer. */
const PATIENCE_MS = 180_000;

/** The designs that are not in `cards/files`. A new version of one is another folder, so it is missing too. */
export const missingDesigns = (rootDir: string) =>
  CARD_TEMPLATE_IDS.filter((id) => !existsSync(join(rootDir, 'cards/files', cardTemplatePath(id))));

/** Brings the ones that are missing. Answers whether they are all there. */
export async function bringDesigns(
  rootDir: string,
  download: () => Promise<unknown>,
  logger: Pick<ReturnType<typeof useLogger>, 'info' | 'warn'>,
): Promise<boolean> {
  const missing = missingDesigns(rootDir);
  if (missing.length === 0) return true;
  logger.info(`Downloading the card designs of /study, only this once: ${missing.join(', ')}`);
  try {
    await download();
  } catch (error) {
    const { stderr, message } = error as Error & { stderr?: string };
    logger.warn(`They could not be downloaded.\n${stderr?.trim() || message}`);
  }
  const left = missingDesigns(rootDir);
  if (left.length === 0) return true;
  logger.warn(`/study only offers our own card design: ${left.join(', ')} missing. Start again to retry.`);
  return false;
}

export default defineNuxtModule({
  meta: { name: 'card-designs' },

  async setup(_options, nuxt) {
    if (!nuxt.options.dev || nuxt.options._prepare) return;
    const { rootDir, runtimeConfig } = nuxt.options;
    const download = () =>
      promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/fetchCardTemplates.ts'], {
        cwd: rootDir,
        env: { ...process.env, TSX_TSCONFIG_PATH: 'cards/tsconfig.json' },
        timeout: PATIENCE_MS,
      });
    if (!(await bringDesigns(rootDir, download, useLogger('card-designs')))) {
      runtimeConfig.public.cardOrigin = '';
      delete process.env[VARIABLE];
      return;
    }
    if (runtimeConfig.public.cardOrigin) return;
    // The port is only known now. Straight to this server, also behind portless, which knows nothing of a second name.
    // Browsers take any `*.localhost` for this computer.
    nuxt.hook('listen', (server) => {
      const address = server.address();
      if (address && typeof address === 'object') process.env[VARIABLE] = `http://cards.localhost:${address.port}`;
    });
  },
});
