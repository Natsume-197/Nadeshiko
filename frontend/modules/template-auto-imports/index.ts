import { readFileSync } from 'node:fs';
import { glob } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { defineNuxtModule, updateTemplates, useLogger } from '@nuxt/kit';

/**
 * Nuxt declares every auto-import as a property of every component, for the templates. The templates use one in ten,
 * and TypeScript works out the whole list again for each component: a third of the memory and time of the type check.
 * Here only the ones that a template names are declared. Scripts are not affected: they do not read that list.
 *
 * A template that is the first to name one needs the list written again. The dev server does it when the file is saved,
 * and `nuxi prepare` does it for CI and the pre-push hook. Until then the type check says that the property is missing.
 */

const TYPES = 'types/imports.d.ts';
const LIST = /(interface ComponentCustomProperties \{\n)([\s\S]*?)(\n {2}\})/;
const PROPERTY = /^\s*readonly ([$\w]+):/;

/** Every word outside the scripts, so more than what the template reads but never less. Styles count for `v-bind()`. */
export const wordsOutsideScripts = (source: string): Set<string> =>
  new Set(source.replace(/<script\b[\s\S]*?<\/script>/g, '').match(/[$A-Z_a-z][$\w]*/g));

/** The declarations with only the properties in `words`, and the names left out. Null when the list is not there. */
export function keepNamed(types: string, words: ReadonlySet<string>): { types: string; left: Set<string> } | null {
  const list = types.match(LIST)?.[2];
  if (list === undefined) return null;
  const left = new Set<string>();
  const kept = list.split('\n').filter((line) => {
    const name = line.match(PROPERTY)?.[1];
    if (!name || words.has(name)) return true;
    left.add(name);
    return false;
  });
  // A function, because the names may start with `$`.
  return { types: types.replace(LIST, (_all, open, _list, close) => `${open}${kept.join('\n')}${close}`), left };
}

async function wordsOfComponents(srcDir: string): Promise<Set<string>> {
  const words = new Set<string>();
  for await (const file of glob('**/*.vue', { cwd: srcDir })) {
    for (const word of wordsOutsideScripts(readFileSync(join(srcDir, file), 'utf8'))) words.add(word);
  }
  return words;
}

export default defineNuxtModule({
  meta: { name: 'template-auto-imports' },

  setup(_options, nuxt) {
    const { srcDir } = nuxt.options;
    let left = new Set<string>();

    nuxt.hook('imports:context', (context) => {
      const generate = context.generateTypeDeclarations;
      context.generateTypeDeclarations = async (options) => {
        const types = await generate(options);
        const trimmed = keepNamed(types, await wordsOfComponents(srcDir));
        if (!trimmed) {
          useLogger('template-auto-imports').warn(
            `ComponentCustomProperties is not in ${TYPES} as expected, so the type check reads every auto-import again.`,
          );
          return types;
        }
        left = trimmed.left;
        return trimmed.types;
      };
    });

    nuxt.hook('builder:watch', async (event, path) => {
      if (!path.endsWith('.vue') || (event !== 'add' && event !== 'change')) return;
      const words = wordsOutsideScripts(readFileSync(resolve(srcDir, path), 'utf8'));
      if (left.isDisjointFrom(words)) return;
      await updateTemplates({ filter: (template) => template.filename === TYPES });
    });
  },
});
