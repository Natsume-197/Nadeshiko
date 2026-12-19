import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { englishAttributes, findEnglishAttributes } from './check-english-attributes.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the request picker labels af792f2f moved into the locales', () => {
  const source = `<template>
  <input v-model="query" placeholder="Search Nadeshiko media" aria-label="Search Nadeshiko media">
  <button type="button" aria-label="Clear linked media" @click="clear" />
</template>`;
  const errors = englishAttributes('frontend/app/components/admin/RequestMediaPicker.vue', source);
  assert.deepEqual(
    errors.map((error) => error.split(' ').slice(0, 2).join(' ')),
    [
      'frontend/app/components/admin/RequestMediaPicker.vue:2 placeholder',
      'frontend/app/components/admin/RequestMediaPicker.vue:2 aria-label',
      'frontend/app/components/admin/RequestMediaPicker.vue:3 aria-label',
    ],
  );
});

test('flags an English template literal bound to alt', () => {
  const source = '<template><img :alt="`Cover art for ${mediaName(media)}`"></template>';
  assert.equal(englishAttributes('a.vue', source).length, 1);
});

test('leaves locale keys, single words and names alone', () => {
  const source = `<template>
  <img :alt="$t('common.coverAlt', { name })" alt="" title="Nadeshiko">
  <span :title="\`\${kanji.character} · \${label}\`" aria-label="CSV" />
</template>`;
  assert.deepEqual(englishAttributes('a.vue', source), []);
});

test('the working tree has no English attribute text', () => {
  assert.deepEqual(findEnglishAttributes(repoRoot), []);
});
