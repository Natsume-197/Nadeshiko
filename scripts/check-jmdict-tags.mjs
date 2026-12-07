/**
 * JMdict tag tables are declared once, and a mock of `identify` keeps the module's other exports.
 *
 * `wordAttribution.ts` grew a second NAME_TYPES / POS_FAMILIES / SEARCH_ONLY / RARE because
 * `dictionaryController.test.ts` mocks `@app/services/dictionary/identify` with only `identifyWord`
 * (83fc3663). Loading the real attribution module then threw, and 3f9514db (#680) copied the tables
 * so initialisation would survive the mock. The copy is the weed: the two lists can diverge, and the
 * comment that they are "verified 1:1" was not a check.
 *
 * The tables live in `backend/app/services/dictionary/jmdictTags.ts`. A mock of `identify` has to
 * spread `importOriginal`, the same way the internal-proxy mock in that test already does.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TAG_NAMES = ['NAME_TYPES', 'SEARCH_ONLY', 'RARE', 'POS_FAMILIES'];
const TAGS_FILE = 'backend/app/services/dictionary/jmdictTags.ts';
const IDENTIFY_MODULE = '@app/services/dictionary/identify';
/** The verb-family predicate. It was copied verbatim into wordAttribution.ts in 3f9514db. */
const COPIED_VERB_PREDICATE = "c !== 'vt' && c !== 'vi'";

const DECLARATION = new RegExp(String.raw`(?:^|\n)[ \t]*(?:export[ \t]+)?const[ \t]+(${TAG_NAMES.join('|')})\b`, 'g');

export function copiesVerbFamilyPredicate(rel, source) {
  return rel !== TAGS_FILE && source.includes(COPIED_VERB_PREDICATE);
}

export function tagDeclarations(source) {
  return [...source.matchAll(DECLARATION)].map((match) => match[1]);
}

/** `vi.mock(...)` calls, with strings skipped so a `)` inside a quote cannot end the call early. */
export function viMockCalls(source) {
  const calls = [];
  let cursor = 0;
  while (cursor < source.length) {
    const start = source.indexOf('vi.mock(', cursor);
    if (start === -1) break;
    let depth = 0;
    let quote = '';
    let escaped = false;
    let end = start;
    for (let i = start + 'vi.mock'.length; i < source.length; i++) {
      const char = source[i];
      if (quote) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === quote) quote = '';
        continue;
      }
      if (char === '"' || char === "'" || char === '`') {
        quote = char;
        continue;
      }
      if (char === '(') depth++;
      else if (char === ')') {
        depth--;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    if (end === start) end = start + 'vi.mock('.length;
    calls.push(source.slice(start, end));
    cursor = end;
  }
  return calls;
}

export function identifyMocksMissingOriginal(source) {
  const offenders = [];
  for (const call of viMockCalls(source)) {
    const moduleName = call.match(/vi\.mock\(\s*(['"`])([^'"`]+)\1/);
    if (!moduleName || moduleName[2] !== IDENTIFY_MODULE) continue;
    if (!call.includes('importOriginal')) offenders.push(call.replace(/\s+/g, ' ').trim());
  }
  return offenders;
}

function walkTs(dir, out) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === 'generated') continue;
    const path = join(dir, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) walkTs(path, out);
    else if (entry.endsWith('.ts')) out.push(path);
  }
  return out;
}

export function findJmdictTagDrift(root) {
  const errors = [];
  const backend = join(root, 'backend');
  const byName = new Map(TAG_NAMES.map((name) => [name, []]));
  const files = walkTs(backend, []);
  for (const file of files) {
    const rel = relative(root, file);
    const source = readFileSync(file, 'utf8');
    for (const name of tagDeclarations(source)) byName.get(name).push(rel);
    if (copiesVerbFamilyPredicate(rel, source)) {
      errors.push(
        `${rel} copies the verb-family predicate (${COPIED_VERB_PREDICATE}). That expression lived in both identify.ts and wordAttribution.ts after 3f9514db. Call POS_FAMILIES from ${TAGS_FILE}.`,
      );
    }
    for (const call of identifyMocksMissingOriginal(source)) {
      errors.push(
        `${rel} mocks ${IDENTIFY_MODULE} without importOriginal: \`${call}\`. Spread the real module and override identifyWord, as the internal-proxy mock in that file does. The factory that returned only { identifyWord } (83fc3663) is why the tag tables were copied.`,
      );
    }
  }
  for (const name of TAG_NAMES) {
    const declaredIn = byName.get(name);
    const extras = declaredIn.filter((file) => file !== TAGS_FILE);
    if (!declaredIn.includes(TAGS_FILE)) {
      errors.push(
        `${name} must be declared in ${TAGS_FILE}. Word attribution used to keep a second copy so a partial mock of identify would still load (3f9514db). Import it from there.`,
      );
    }
    for (const file of extras) {
      errors.push(
        `${file} declares ${name}. Declare it only in ${TAGS_FILE} and import it. The second copy was added in 3f9514db so tests that mock identify with only identifyWord would not crash.`,
      );
    }
  }

  return errors;
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const errors = findJmdictTagDrift(root);
  if (errors.length > 0) {
    console.error(`JMdict tag check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('JMdict tag check passed: one table, identify mocks keep the real exports');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
