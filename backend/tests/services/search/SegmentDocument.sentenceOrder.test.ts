import { afterEach, describe, expect, it } from 'vitest';
import { SegmentDocument } from '@app/services/search/SegmentDocument';
import { Cache } from '@lib/cache';
import { setupSearchSuite } from '../../helpers/searchSetup';
import { isEsAvailable, seedSegmentsIntoEs } from '../../helpers/esFixtures';
import { sentence } from '../../helpers/wordSearchFixtures';

const particle = (s: string) => [s, { p: '助詞', kind: 'function' }] as [string, object];
const verb = (s: string, d: string) => [s, { d, p: '動詞' }] as [string, object];

/** Says the word twice, so on the words alone it is the best match, but the line is cut off at a comma. */
const CUT_OFF = sentence(
  ['交通'],
  particle('も'),
  ['交通'],
  particle('も'),
  ['昨日'],
  particle('から'),
  ['ずっと', { p: '副詞' }],
  verb('止まっていて', '止まる'),
  ['、'],
);
const WHOLE = sentence(
  ['駅'],
  particle('まで'),
  particle('の'),
  ['交通'],
  particle('が'),
  ['昨日'],
  particle('から'),
  ['ずっと', { p: '副詞' }],
  verb('止まっている', '止まる'),
  ['らしい', { p: '助動詞', kind: 'function' }],
);

const esAvailable = await isEsAvailable();

describe.skipIf(!esAvailable)('the default order (integration)', () => {
  setupSearchSuite();
  afterEach(() => Cache.invalidate(SegmentDocument.VARIETY_ROUNDS_CACHE));

  it.each([
    ['by default', {}],
    ['with a length range', { segmentLengthChars: { min: 5, max: 60 } }],
  ])('puts a whole sentence before one that is cut off, and keeps both: %s', async (_name, filters) => {
    await seedSegmentsIntoEs({}, [CUT_OFF, WHOLE]);

    const { segments } = await SegmentDocument.search({
      query: { search: '交通', exactMatch: false },
      filters: { status: ['ACTIVE'], category: ['ANIME'], ...filters },
      take: 10,
    });

    expect(segments.map((segment) => segment.textJa.content)).toEqual([WHOLE.contentJa, CUT_OFF.contentJa]);
  });
});
