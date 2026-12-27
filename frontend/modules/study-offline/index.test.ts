import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { filesOf, LOGO } from './index';

const manifest = {
  'entry.js': { file: 'entry.js', isEntry: true, imports: ['_vue.js'], css: ['entry.css'] },
  '_vue.js': { file: 'vue.js' },
  'pages/study/review.vue': { file: 'review.js', imports: ['_vue.js', '_card.js'], css: ['review.css'] },
  '_card.js': { file: 'card.js', imports: ['pages/study/review.vue'], assets: ['mark.svg'] },
  'pages/about.vue': { file: 'about.js', imports: ['_vue.js'] },
};

test('a page brings its files, the ones those import, and the entry of the site', () => {
  expect(filesOf(manifest, ['pages/study/review.vue']).sort()).toEqual(
    ['card.js', 'entry.css', 'entry.js', 'mark.svg', 'review.css', 'review.js', 'vue.js'].sort(),
  );
});

test('the logo it keeps is the one of the header', () => {
  const site = join(import.meta.dirname, '../..');
  expect(readFileSync(join(site, 'app/components/layout/Header.vue'), 'utf8')).toContain(`src="${LOGO}"`);
  expect(existsSync(join(site, 'public', LOGO))).toBe(true);
});

test('a page that was renamed stops the build, instead of failing in the middle of a tunnel', () => {
  expect(() => filesOf(manifest, ['pages/study/session.vue'])).toThrow('pages/study/session.vue');
});
