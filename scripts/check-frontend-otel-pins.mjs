#!/usr/bin/env node
/**
 * The frontend image installs OpenTelemetry beside Nitro, pinned to the lockfile.
 *
 * The Dockerfile comment says those pins match the lockfile. #826 moved the app to sdk-node 0.303 /
 * instrumentations 0.73, 0.40 and 0.37, and left the image on 0.301 / 0.71 / 0.38 / 0.35. The
 * production process then loaded a different SDK than the one `npm ci` tested.
 *
 * Fix: pin each `@opentelemetry/*` package in frontend/Dockerfile to the version in package-lock.json.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export const DOCKERFILE = 'frontend/Dockerfile';
export const LOCKFILE = 'package-lock.json';

const PIN = /@opentelemetry\/([a-z0-9-]+)@([0-9][^\\\s]*)/g;

/**
 * @param {string} source
 * @returns {Map<string, string>}
 */
export function dockerfileOtelPins(source) {
  /** @type {Map<string, string>} */
  const pins = new Map();
  for (const match of source.matchAll(PIN)) pins.set(`@opentelemetry/${match[1]}`, match[2]);
  return pins;
}

/**
 * @param {string} lockfile
 * @param {string} name
 * @returns {string | null}
 */
export function lockfileVersion(lockfile, name) {
  const block = lockfile.match(
    new RegExp(`"node_modules/${name.replace('/', '\\/')}":\\s*\\{\\s*"version":\\s*"([^"]+)"`),
  );
  return block?.[1] ?? null;
}

/**
 * @param {string} root
 * @returns {string[]}
 */
export function findFrontendOtelPinDrift(root) {
  /** @type {string[]} */
  const errors = [];
  const dockerfile = readFileSync(join(root, DOCKERFILE), 'utf8');
  const lockfile = readFileSync(join(root, LOCKFILE), 'utf8');
  const pins = dockerfileOtelPins(dockerfile);
  if (pins.size === 0) {
    errors.push(`${DOCKERFILE} must pin the OpenTelemetry packages the production image installs.`);
    return errors;
  }
  for (const [name, pinned] of pins) {
    const locked = lockfileVersion(lockfile, name);
    if (!locked) {
      errors.push(`${LOCKFILE} has no ${name} entry for the pin in ${DOCKERFILE}.`);
      continue;
    }
    if (pinned !== locked) {
      errors.push(
        `${DOCKERFILE} pins ${name}@${pinned}, but ${LOCKFILE} has ${locked}. #826 moved the app and left the image behind.`,
      );
    }
  }
  return errors;
}

function main() {
  const root = process.argv[2] ? resolve(process.argv[2]) : repoRoot;
  const errors = findFrontendOtelPinDrift(root);
  if (errors.length > 0) {
    console.error(`Frontend OpenTelemetry pin check failed (${errors.length}):\n`);
    for (const error of errors) console.error(`- ${error}\n`);
    process.exit(1);
  }
  console.log('Frontend OpenTelemetry pin check passed: the image matches the lockfile');
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
