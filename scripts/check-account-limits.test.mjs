import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  copyEmbedsLimitDigit,
  findAccountLimitDrift,
  hardcodedDictionaryLimitLiterals,
} from './check-account-limits.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the dictionary tests from 7c69e3c9^, which still said limit of 2', () => {
  // backend/tests/services/dictionary/customDictionaryService.test.ts at 7c69e3c9^
  // (FREE_MAX_DICTIONARIES was already 3; 46a23309 had to repeat the edit, 3 → 5).
  const stale = hardcodedDictionaryLimitLiterals(
    "    expect(third.body.detail).toContain('limit of 2');\n    expect(tooBig.body.detail).toContain('60 MB limit');",
  );
  assert.deepEqual(stale, [
    "expect(third.body.detail).toContain('limit of 2');",
    "expect(tooBig.body.detail).toContain('60 MB limit');",
  ]);
});

test('flags the support copy that still said 10 dictionaries and 10/30 open requests', () => {
  // frontend/i18n/locales/en.json before this change, including at 46a23309 where the
  // constants became 15 dictionaries and 5/15 open requests.
  assert.equal(copyEmbedsLimitDigit('Patrons can upload up to 10 dictionaries (95 MB each).'), true);
  assert.equal(
    copyEmbedsLimitDigit('You can have 10 open requests at a time (30 for patrons) and file up to 5 a day.'),
    true,
  );
  assert.equal(copyEmbedsLimitDigit('Patrons can upload up to {max} dictionaries ({zipMb} MB each).'), false);
  assert.equal(
    copyEmbedsLimitDigit(
      'You can have {free} open requests at a time ({patron} for patrons) and file up to {daily} a day.',
    ),
    false,
  );
});

test('the working tree keeps a single source for account limits', () => {
  assert.deepEqual(findAccountLimitDrift(repoRoot), []);
});
