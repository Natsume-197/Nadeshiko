import { expect, test } from 'vitest';
import { ankiSearchReturn } from './ankiSearchReturn';

test.each(['/es/search/%E7%8C%AB', '/media/frieren/sentences', '/pt-BR/search', '/search'])(
  'preserves the current scope on %s',
  (path) => {
    const fullPath = path + '?episode=2&media=abc#results';
    expect(ankiSearchReturn({ path, fullPath }, '/search')).toBe(fullPath);
  },
);

test('returns to the sentences of the episode the reader was preparing', () => {
  const path = '/ja/media/frieren/episodes/7';
  expect(ankiSearchReturn({ path, fullPath: path }, '/ja/search')).toBe('/ja/media/frieren/sentences?episode=7');
});

test.each(['/user/settings', '//elsewhere/search', '/tools/vocabulary', '/collection/private'])(
  'falls back on %s',
  (path) => {
    expect(ankiSearchReturn({ path, fullPath: path }, '/es/search')).toBe('/es/search');
  },
);
