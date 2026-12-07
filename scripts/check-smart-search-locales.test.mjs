import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { copiedSmartSearchCopy, findCopiedSmartSearchCopy, placeholders } from './check-smart-search-locales.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the English paywall body copied into Japanese on 96a57536', () => {
  const body =
    "Hear the word you're learning in real scenes where it's the only thing you don't know. Unlimited i+0 to i+3 with Seed, from $5 a month.";
  const errors = copiedSmartSearchCopy({
    en: { 'comprehensionFilter.paywall.body': body, 'comprehensionFilter.off': 'Off' },
    ja: { 'comprehensionFilter.paywall.body': body, 'comprehensionFilter.off': 'Off' },
    es: { 'comprehensionFilter.paywall.body': 'traducido', 'comprehensionFilter.off': 'Off' },
    id: { 'comprehensionFilter.paywall.body': 'x', 'comprehensionFilter.off': 'Mati' },
    'pt-BR': { 'comprehensionFilter.paywall.body': 'x', 'comprehensionFilter.off': 'Desligado' },
    'zh-CN': { 'comprehensionFilter.paywall.body': 'x', 'comprehensionFilter.off': '关闭' },
    'zh-Hant': { 'comprehensionFilter.paywall.body': 'x', 'comprehensionFilter.off': '關閉' },
  });
  assert.ok(errors.some((error) => error.includes('ja.json comprehensionFilter.paywall.body')));
  assert.ok(errors.some((error) => error.includes('es.json comprehensionFilter.off')));
  assert.equal(placeholders('Try i+{n}'), placeholders('i+{n} を試す'));
});

test('the working tree translates Smart Search filter copy', () => {
  assert.deepEqual(findCopiedSmartSearchCopy(repoRoot), []);
});
