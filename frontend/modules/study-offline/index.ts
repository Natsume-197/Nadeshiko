import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { addServerHandler, createResolver, defineNuxtModule } from '@nuxt/kit';

/** What opens without a connection: two pages, the layout of each, and how every page writes dates and numbers. */
const PARTS = [
  'pages/study/index.vue',
  'pages/study/review.vue',
  'layouts/default.vue',
  'layouts/review.vue',
  '../i18n/i18n.config.ts',
];

/** The one of the header, which the build knows nothing of. */
export const LOGO = '/logo-38d6e06a.webp';

interface Chunk {
  file: string;
  isEntry?: boolean;
  imports?: string[];
  css?: string[];
  assets?: string[];
}

/** Every file of the build that those parts load, from what each chunk says it imports. */
export function filesOf(manifest: Record<string, Chunk>, parts: readonly string[]): string[] {
  const missing = parts.filter((part) => !manifest[part]);
  if (missing.length > 0) throw new Error(`The build has no ${missing.join(', ')}`);

  const seen = new Set<string>();
  const files = new Set<string>();
  function add(id: string): void {
    const chunk = manifest[id];
    if (!chunk || seen.has(id)) return;
    seen.add(id);
    for (const file of [chunk.file, ...(chunk.css ?? []), ...(chunk.assets ?? [])]) files.add(file);
    chunk.imports?.forEach(add);
  }
  for (const [id, { isEntry }] of Object.entries(manifest)) if (isEntry) add(id);
  parts.forEach(add);
  return [...files];
}

/** Writes `/study-sw.js`, which opens the study pages without a connection. Only a production build has one. */
export default defineNuxtModule({
  meta: { name: 'study-offline' },

  setup(_options, nuxt) {
    if (nuxt.options.dev) return;
    const folder = join(nuxt.options.buildDir, 'study-offline');
    const { resolve } = createResolver(import.meta.url);
    let hashes: Record<string, string> = {};

    addServerHandler({ middleware: true, handler: resolve('./page') });
    nuxt.hook('nitro:config', (config) => {
      config.publicAssets ??= [];
      config.publicAssets.push({ dir: folder, baseURL: '/', maxAge: 0 });
    });
    nuxt.hook('nitro:init', (nitro) => {
      // Where @nuxtjs/i18n leaves the name each language's texts have in this build.
      hashes = JSON.parse(String(nitro.options.replace.__I18N_LOCALE_HASHES__));
    });
    nuxt.hook('build:manifest', async (manifest) => {
      const base = nuxt.options.app.buildAssetsDir;
      const page = {
        build: base,
        files: [...filesOf(manifest as Record<string, Chunk>, PARTS).map((file) => base + file), LOGO],
        texts: Object.fromEntries(
          Object.entries(hashes).map(([language, hash]) => [language, `/_i18n/${hash}/${language}/messages.json`]),
        ),
      };
      const source = await readFile(resolve('./worker.js'), 'utf8');
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, 'study-sw.js'), source.replace('= PAGE;', `= ${JSON.stringify(page)};`));
    });
  },
});
