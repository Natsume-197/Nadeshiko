import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareToBaseline, englishCopies, readCopies } from './check-locale-copies.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const baseline = JSON.parse(readFileSync(join(repoRoot, 'frontend/i18n/english-copies.json'), 'utf8'));

test('flags mining.leeches.ankiOffline left in English in id and pt-BR on c0243bb6', () => {
  const en = 'Anki offline';
  const copies = englishCopies({
    en: { 'mining.leeches.ankiOffline': en },
    es: { 'mining.leeches.ankiOffline': 'Anki sin conexión' },
    ja: { 'mining.leeches.ankiOffline': 'Anki未接続' },
    id: { 'mining.leeches.ankiOffline': en },
    'pt-BR': { 'mining.leeches.ankiOffline': en },
    'zh-CN': { 'mining.leeches.ankiOffline': 'Anki 未连接' },
    'zh-Hant': { 'mining.leeches.ankiOffline': 'Anki 未連線' },
  });
  const errors = compareToBaseline(copies, {});
  assert.deepEqual(errors.map((error) => error.split(' ')[0]).sort(), ['id.json', 'pt-BR.json']);
});

test('a single word or a name that stays English is not a copy', () => {
  const copies = englishCopies({ en: { a: 'YouTube', b: 'Off' }, ja: { a: 'YouTube', b: 'Off' } });
  assert.deepEqual(copies.ja, []);
});

test('an entry translated since the baseline has to leave it', () => {
  const errors = compareToBaseline({ ja: [] }, { ja: ['support.title'] });
  assert.ok(errors[0].includes('Remove it from frontend/i18n/english-copies.json'));
});

test('the working tree adds no English copies', () => {
  assert.deepEqual(compareToBaseline(readCopies(repoRoot), baseline), []);
});
