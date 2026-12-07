// Compares a local media detail or search response to values declared before
// the request. An empty 200 and a body copied from the response are not a pass.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * @param {Record<string, unknown> | null} body
 * @param {{ mediaPublicId: string, slug?: string, nameEn?: string }} expected
 * @returns {string[]}
 */
export function mediaDetailProblems(body, expected) {
  /** @type {string[]} */
  const problems = [];
  if (!body || typeof body !== 'object') {
    problems.push('media detail body is empty');
    return problems;
  }
  if (body.publicId !== expected.mediaPublicId) {
    problems.push(`media publicId ${String(body.publicId)} != declared ${expected.mediaPublicId}`);
  }
  if (expected.slug !== undefined && body.slug !== expected.slug) {
    problems.push(`media slug ${String(body.slug)} != declared ${expected.slug}`);
  }
  if (expected.nameEn !== undefined && body.nameEn !== expected.nameEn) {
    problems.push(`media nameEn ${String(body.nameEn)} != declared ${expected.nameEn}`);
  }
  return problems;
}

/**
 * @param {Record<string, unknown> | null} body
 * @param {{ segmentPublicId: string, textJa: string, mediaPublicId: string }} expected
 * @returns {string[]}
 */
export function searchFixtureProblems(body, expected) {
  /** @type {string[]} */
  const problems = [];
  const segments = body && Array.isArray(body.segments) ? body.segments : [];
  const segment = segments[0];
  if (!segment || typeof segment !== 'object') {
    problems.push('POST /v1/search returned no segments[0]. An empty 200 is a blocker, not a pass.');
    return problems;
  }
  const row = /** @type {Record<string, unknown>} */ (segment);
  if (row.publicId !== expected.segmentPublicId) {
    problems.push(`segments[0].publicId ${String(row.publicId)} != declared ${expected.segmentPublicId}`);
  }
  const textJa = row.textJa;
  const text = textJa && typeof textJa === 'object' ? /** @type {Record<string, unknown>} */ (textJa).content : textJa;
  if (text !== expected.textJa) {
    problems.push('segments[0].textJa.content does not equal the text declared before the request.');
  }
  const nested =
    row.media && typeof row.media === 'object'
      ? /** @type {Record<string, unknown>} */ (row.media).publicId
      : undefined;
  const mediaId = row.mediaPublicId ?? nested;
  if (mediaId !== expected.mediaPublicId) {
    problems.push(`segment media ${String(mediaId)} != declared ${expected.mediaPublicId}`);
  }
  return problems;
}

function main() {
  const kind = process.argv[2];
  const file = process.argv[3];
  if ((kind !== 'media' && kind !== 'search') || !file) {
    console.error('Usage: node scripts/verify-http.mjs <media|search> <body.json>');
    console.error('media reads VERIFY_MEDIA_PUBLIC_ID, VERIFY_EXPECT_SLUG, VERIFY_EXPECT_NAME_EN');
    console.error('search reads VERIFY_EXPECT_SEGMENT_ID, VERIFY_EXPECT_TEXT_JA, VERIFY_MEDIA_PUBLIC_ID');
    process.exit(2);
  }
  const body = JSON.parse(readFileSync(file, 'utf8'));
  const problems =
    kind === 'media'
      ? mediaDetailProblems(body, {
          mediaPublicId: process.env.VERIFY_MEDIA_PUBLIC_ID ?? '',
          slug: process.env.VERIFY_EXPECT_SLUG,
          nameEn: process.env.VERIFY_EXPECT_NAME_EN,
        })
      : searchFixtureProblems(body, {
          segmentPublicId: process.env.VERIFY_EXPECT_SEGMENT_ID ?? '',
          textJa: process.env.VERIFY_EXPECT_TEXT_JA ?? '',
          mediaPublicId: process.env.VERIFY_MEDIA_PUBLIC_ID ?? '',
        });
  if (problems.length > 0) {
    for (const problem of problems) console.error(`- ${problem}`);
    process.exit(1);
  }
  console.log(`${kind} fixture matches the values declared before the request`);
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main();
