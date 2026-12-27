import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findKanaCopies, kanaCopies } from './check-kana-helpers.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the toKatakana copy a741e164 added to the empty-search suggestions', () => {
  const source = `<script setup lang="ts">
import { isWordQuery, toHiragana } from '#shared/utils/wordEntry';

function toKatakana(text: string): string {
  return text.replace(/[ぁ-ゖ]/g, (char) => String.fromCharCode(char.charCodeAt(0) + 0x60));
}
</script>`;
  const errors = kanaCopies('frontend/app/components/search/EmptySuggestions.vue', source);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /EmptySuggestions\.vue:4 defines toKatakana\. Import it from #shared\/utils\/wordEntry/);
});

test('flags the toHiragana copy 6162b9cf added to the difficulty sort', () => {
  const source = `function toHiragana(text: string): string {\n  return text;\n}\n`;
  const errors = kanaCopies('backend/app/services/search/segmentDocument/difficulty.ts', source);
  assert.match(errors[0], /difficulty\.ts:1 defines toHiragana\. Import it from @app\/services\/parser\/combine\/kana/);
});

test('the shared package has a home of its own, because it can not import the others', () => {
  const source = 'const toHiragana = (text) => text;';
  assert.match(kanaCopies('packages/nadeshiko-shared/src/ankiCards.ts', source)[0], /Import it from \.\/kana/);
  assert.deepEqual(kanaCopies('packages/nadeshiko-shared/src/kana.ts', source), []);
});

test('the homes and callers pass', () => {
  assert.deepEqual(kanaCopies('frontend/shared/utils/wordEntry.ts', 'export function toHiragana() {}'), []);
  assert.deepEqual(kanaCopies('frontend/app/x.ts', 'const readings = toHiragana(reading);'), []);
});

test('the working tree defines each helper once per runtime', () => {
  assert.deepEqual(findKanaCopies(repoRoot), []);
});
