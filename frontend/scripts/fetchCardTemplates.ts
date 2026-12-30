#!/usr/bin/env node
// Downloads the community card templates into cards/files/, from the fixed releases listed in cards/packages.ts. Each
// download has to match its checksum. What is already there is left alone.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zstdDecompressSync } from 'node:zlib';
import initSqlJs from 'sql.js';
import { noteTypes, openAnkiFile } from '~/utils/ankiFile';
import { CARD_TEMPLATE_IDS, type CardTemplateId, cardTemplatePath } from '#shared/utils/cardTemplates';
import {
  changeNotice,
  licenseNotice,
  TEMPLATE_PACKAGES,
  type RemoteFile,
  type TemplatePackage,
} from '~~/cards/packages';
import { sliceFont } from '~~/scripts/fontSlices';

const FILES = fileURLToPath(new URL('../cards/files/', import.meta.url));
const TRIES = 3;

async function download({ url, sha256 }: RemoteFile): Promise<Uint8Array<ArrayBuffer>> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const found = createHash('sha256').update(bytes).digest('hex');
      if (found !== sha256) throw new Error(`its checksum is ${found} instead of ${sha256}`);
      return bytes;
    } catch (error) {
      if (attempt === TRIES) throw new Error(`Could not download ${url}`, { cause: error });
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }
  }
}

/** Writes the whole folder at once: one left halfway would look finished the next time. */
async function writeFolder(path: string, files: ReadonlyMap<string, Uint8Array | string>): Promise<void> {
  const target = join(FILES, path);
  const draft = `${target.replace(/\/$/, '')}.part`;
  await rm(draft, { recursive: true, force: true });
  for (const [name, content] of files) {
    const file = join(draft, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  await rename(draft, target);
}

/** Whose it is, what we changed and every license whole, in one text. */
async function licenseText(id: CardTemplateId, { license, otherLicense }: TemplatePackage): Promise<string> {
  const texts = await Promise.all([license, ...(otherLicense ? [otherLicense] : [])].map(download));
  return [licenseNotice(id), ...texts.map((text) => new TextDecoder().decode(text))].join(`\n${'='.repeat(80)}\n\n`);
}

async function fetchTemplate(id: CardTemplateId, SQL: initSqlJs.SqlJsStatic): Promise<void> {
  const source: TemplatePackage = TEMPLATE_PACKAGES[id];
  const [bytes, license] = await Promise.all([download(source.package), licenseText(id, source)]);
  const anki = await openAnkiFile(new Blob([bytes]), {
    SQL,
    unzstd: (data) => new Uint8Array(zstdDecompressSync(data)),
  });
  const noteType = noteTypes(anki).find((type) => type.name === source.noteType);
  const card = noteType?.cards[0];
  if (!noteType || !card || noteType.cards.length > 1) {
    throw new Error(`${source.package.url} has no note type "${source.noteType}" with one card`);
  }
  const { name, css } = noteType;
  const fields = noteType.fields.map((field) => field.name);
  const original = { id: noteType.id, name, card: card.name, fields, front: card.front, back: card.back, css };
  const files = new Map<string, Uint8Array | string>([
    ['LICENSE.txt', license],
    ['note-type.json', JSON.stringify({ ...original, files: source.files, license })],
  ]);
  for (const file of source.files) {
    const media = anki.media.get(file);
    if (!media) throw new Error(`${source.package.url} has no file ${file}`);
    files.set(file, await media.read());
  }
  for (const file of source.others ?? []) files.set(file.name, await download(file));
  anki.close();

  // The same template, as the site draws it: `site.json` in place of `note-type.json`, with `site.css` before it.
  let forSite = JSON.stringify(original);
  const rules: string[] = [];
  for (const [family, file] of Object.entries(source.fonts ?? {})) {
    const slices = await sliceFont(family, files.get(file) as Uint8Array, 'fonts/');
    for (const [name, content] of slices.files) files.set(name, content);
    rules.push(slices.css);
    forSite = forSite.replaceAll(new RegExp(`@font-face \\{[^}]*${file.replaceAll('.', '\\.')}[^}]*\\}`, 'g'), '');
    if (forSite.includes(file)) throw new Error(`${source.package.url} uses ${file} in some other way`);
  }
  for (const [from, to] of source.changes ?? []) {
    if (!forSite.includes(from)) throw new Error(`${source.package.url} no longer has ${from}`);
    forSite = forSite.replaceAll(from, to);
  }
  if (forSite !== JSON.stringify(original)) {
    if (!source.changed) throw new Error(`${name} is changed for the site: say when and how in cards/packages.ts`);
    const notice = `${changeNotice(source.changed)} License: LICENSE.txt. The original: note-type.json.`;
    forSite = JSON.stringify({ notice, ...JSON.parse(forSite) });
  }
  files.set('site.json', forSite);
  files.set('site.css', rules.join(''));
  await writeFolder(cardTemplatePath(id), files);
}

const missing = (path: string) => !existsSync(join(FILES, path));

const wanted = CARD_TEMPLATE_IDS.filter((id) => missing(cardTemplatePath(id)));
if (wanted.length > 0) {
  const SQL = await initSqlJs();
  await Promise.all(
    wanted.map(async (id) => {
      await fetchTemplate(id, SQL);
      console.log(`${id}: ready in cards/files${cardTemplatePath(id)}`);
    }),
  );
}
