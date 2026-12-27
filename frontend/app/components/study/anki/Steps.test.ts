import { readFileSync } from 'node:fs';
import { OLDEST_ANKI } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { expect, test } from 'vitest';

test('the site asks for the same Anki as the add-on', () => {
  const manifest = JSON.parse(readFileSync('../anki-addon/nadeshiko/manifest.json', 'utf8'));
  const [year = 0, month = 0] = OLDEST_ANKI.split('.').map(Number);
  expect(manifest.min_point_version).toBe(year * 10_000 + month * 100);
});
