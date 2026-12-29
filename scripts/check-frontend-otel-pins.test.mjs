import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dockerfileOtelPins, findFrontendOtelPinDrift, lockfileVersion } from './check-frontend-otel-pins.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

test('flags the 0.301 pins #826 left in the frontend image', () => {
  const pins = dockerfileOtelPins(
    '    @opentelemetry/sdk-node@0.301.0 \\\n    @opentelemetry/instrumentation-pino@0.71.0\n',
  );
  assert.equal(pins.get('@opentelemetry/sdk-node'), '0.301.0');
  assert.equal(pins.get('@opentelemetry/instrumentation-pino'), '0.71.0');
  assert.equal(
    lockfileVersion(
      '"node_modules/@opentelemetry/sdk-node": {\n      "version": "0.303.0",',
      '@opentelemetry/sdk-node',
    ),
    '0.303.0',
  );
});

test('the working tree pins the frontend image to the lockfile', () => {
  assert.deepEqual(findFrontendOtelPinDrift(repoRoot), []);
});
