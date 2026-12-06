import { beforeEach, describe, expect, it } from 'vitest';
import { setupTestSuite, TestDataSource } from '../../helpers/setup';
import { loadFixtures } from '../../fixtures/loader';
import { ContentRating, Segment, SegmentStatus, SegmentStorage, type SlimToken } from '@app/models/Segment';
import type { GrammarLessonText, GrammarPoint, GrammarUnit } from '@app/services/grammar/loadPoints';
import {
  grammarIndex,
  grammarLesson,
  importGrammar,
  resetImportedRulesCache,
  ruleHash,
  tagGrammar,
  tagSegments,
} from '@app/services/grammar/store';

setupTestSuite();

const text = (meaning: string, overrides: Partial<GrammarLessonText> = {}): GrammarLessonText => ({
  meaning,
  summary: 's',
  details: { category: 'c', attachesTo: 'a', register: 'r' },
  structure: { standard: [{ attachesTo: 'Verb', form: [{ t: 'もいい', g: 'core' }], find: 'もいい' }], formal: [] },
  usage: [{ heading: 'h', paragraphs: ['p'], examples: ['ですか'] }],
  synonyms: [],
  related: [],
  ...overrides,
});

const point = (slug: string, overrides: Partial<GrammarPoint> = {}): GrammarPoint => ({
  slug,
  patterns: [{ seq: [{ s: slug }] }],
  level: 'N5',
  unit: 1,
  order: 1,
  pattern: slug,
  meaning: `${slug} meaning`,
  lesson: true,
  search: true,
  examples: 'auto',
  pinned: [],
  hidden: [],
  text: text(`${slug} meaning`),
  ...overrides,
});

const UNITS: GrammarUnit[] = [
  { level: 'N5', number: 1, title: 'Saying what something is' },
  { level: 'N5', number: 2, title: 'Particles' },
];

const POINTS = [
  point('desu', { order: 1 }),
  point('da', {
    order: 2,
    text: text('to be (plain)', {
      related: [{ slug: 'desu', pattern: 'です', meaning: 'be', level: 'N5', difference: 'd' }],
    }),
  }),
  point('wa', { unit: 2, order: 1 }),
  // A search-only point: no lesson, no text.
  point('te-iru', { unit: 2, order: 2, lesson: false, text: null }),
];

beforeEach(async () => {
  await importGrammar(TestDataSource, POINTS, UNITS);
});

describe('importGrammar', () => {
  it('reports what would change without writing on a dry run', async () => {
    const changed = { ...POINTS[0], patterns: [{ seq: [{ s: 'でした' }] }] } as GrammarPoint;

    const report = await importGrammar(TestDataSource, [changed, POINTS[1] as GrammarPoint], UNITS, { dryRun: true });

    expect(report).toEqual({ points: 2, units: 2, removed: ['wa', 'te-iru'], ruleChanged: ['desu'] });
    const [row] = await TestDataSource.query(`select rule_hash from grammar.point where slug = 'desu'`);
    expect(row.rule_hash).toBe(ruleHash(POINTS[0] as GrammarPoint));
  });

  it('deletes points no longer in the files and replaces the units', async () => {
    const report = await importGrammar(TestDataSource, [POINTS[0] as GrammarPoint], [UNITS[0] as GrammarUnit]);

    expect(report.removed.sort()).toEqual(['da', 'te-iru', 'wa']);
    const slugs = await TestDataSource.query('select slug from grammar.point order by slug');
    expect(slugs.map((r: { slug: string }) => r.slug)).toEqual(['desu']);
    const units = await TestDataSource.query('select number from grammar.unit');
    expect(units).toHaveLength(1);
  });
});

describe('tagGrammar', () => {
  it('tags only stale points, then marks them tagged', async () => {
    const first = await tagGrammar(TestDataSource, POINTS);
    expect(first.points.sort()).toEqual(['da', 'desu', 'te-iru', 'wa']);
    expect(first).toMatchObject({ sentences: 0, matches: 0 });

    expect((await tagGrammar(TestDataSource, POINTS)).points).toEqual([]);
    expect((await tagGrammar(TestDataSource, POINTS, { slugs: ['wa'] })).points).toEqual(['wa']);
    expect((await tagGrammar(TestDataSource, POINTS, { all: true })).points).toHaveLength(4);
  });

  it('stores each match with its sentence length and each point with its sentence count', async () => {
    const { media } = await loadFixtures(['mediaWithEpisode']);
    const mediaId = Object.values(media)[0]!.id;
    // Tokens whose surface is the point's slug, so the point's one-token rule matches them.
    const sentence = async (n: number, content: string, words: string[]) => {
      let at = 0;
      const tokens: SlimToken[] = words.map((s) => {
        const token = { s, d: s, r: '', b: at, e: at + s.length, p: '', pt: 'noun', kind: 'word' } as SlimToken;
        at += s.length;
        return token;
      });
      return Segment.save({
        uuid: `grammar-${n}`,
        publicId: `gram${String(n).padStart(8, '0')}`,
        mediaId,
        episode: 1,
        position: n,
        status: SegmentStatus.ACTIVE,
        startTimeMs: 0,
        endTimeMs: 1000,
        contentJa: content,
        contentEn: 'English',
        contentEs: 'Español',
        contentEnMt: false,
        contentEsMt: false,
        contentRating: ContentRating.SAFE,
        ratingAnalysis: { scores: {}, tags: {} },
        storage: SegmentStorage.R2,
        storageBasePath: 'media/1',
        hashedId: 'test',
        tokens,
      });
    };
    await sentence(1, 'あいうえおかきくけこ', ['desu', 'x']);
    await sentence(2, 'あいう', ['desu', 'desu']);
    await sentence(3, 'あいうえお', ['wa']);

    const report = await tagGrammar(TestDataSource, POINTS, { all: true });

    expect(report).toMatchObject({ sentences: 3, matches: 4 });
    const matches = await TestDataSource.query(`select point, len from grammar.segment_match order by point, len, b`);
    expect(matches).toEqual([
      { point: 'desu', len: 3 },
      { point: 'desu', len: 3 },
      { point: 'desu', len: 10 },
      { point: 'wa', len: 5 },
    ]);
    const index = await grammarIndex(TestDataSource, 'N5');
    expect(index.units[0]?.points[0]).toMatchObject({ slug: 'desu', sentences: 2 });
    expect(index.units[1]?.points[0]).toMatchObject({ slug: 'wa', sentences: 1 });
    expect((await grammarLesson(TestDataSource, 'desu'))?.sentences).toBe(2);
  });

  it('chooses the re-tagged lessons’ sentences, cleared again when a lesson’s text changes', async () => {
    const picks = async () =>
      Object.fromEntries(
        (await TestDataSource.query('select slug, picks from grammar.point order by slug')).map(
          (r: { slug: string; picks: unknown }) => [r.slug, r.picks !== null],
        ),
      );

    await tagGrammar(TestDataSource, POINTS, { all: true });
    expect(await picks()).toEqual({ da: true, desu: true, 'te-iru': false, wa: true });

    const rewritten = { ...POINTS[0], text: text('to be, rewritten') } as GrammarPoint;
    await importGrammar(TestDataSource, [rewritten, ...POINTS.slice(1)], UNITS);
    expect(await picks()).toEqual({ da: true, desu: false, 'te-iru': false, wa: true });

    // The next read chooses them again and keeps them.
    expect((await grammarLesson(TestDataSource, 'desu'))?.picks.scenes).toEqual([]);
    expect((await picks()).desu).toBe(true);
  });

  it('tags the sentences indexing writes, replacing what they had, and none that are not served', async () => {
    resetImportedRulesCache();
    const { media } = await loadFixtures(['mediaWithEpisode']);
    const mediaId = Object.values(media)[0]!.id;
    const save = (n: number, words: string[], status = SegmentStatus.ACTIVE) => {
      let at = 0;
      const tokens = words.map((s) => {
        const token = { s, d: s, r: '', b: at, e: at + s.length, p: '', pt: 'noun', kind: 'word' } as SlimToken;
        at += s.length;
        return token;
      });
      return Segment.save({
        uuid: `tag-${n}`,
        publicId: `tagx${String(n).padStart(8, '0')}`,
        mediaId,
        episode: 1,
        position: n,
        status,
        startTimeMs: 0,
        endTimeMs: 1000,
        contentJa: words.join(''),
        contentEn: 'English',
        contentEs: 'Español',
        contentEnMt: false,
        contentEsMt: false,
        contentRating: ContentRating.SAFE,
        ratingAnalysis: { scores: {}, tags: {} },
        storage: SegmentStorage.R2,
        storageBasePath: 'media/1',
        hashedId: 'test',
        tokens,
      });
    };
    const fresh = await save(1, ['desu', 'wa']);
    const hidden = await save(2, ['desu'], SegmentStatus.HIDDEN);
    const matchesOf = (id: number) =>
      TestDataSource.query('select point, b, e, len from grammar.segment_match where segment_id = $1 order by b', [id]);

    expect(await tagSegments(TestDataSource, [fresh, hidden])).toBe(2);
    expect(await matchesOf(fresh.id)).toEqual([
      { point: 'desu', b: 0, e: 4, len: 6 },
      { point: 'wa', b: 4, e: 6, len: 6 },
    ]);
    expect(await matchesOf(hidden.id)).toEqual([]);

    // An edit re-tags from scratch: the match the sentence lost is gone.
    fresh.tokens = [{ s: 'wa', d: 'wa', r: '', b: 0, e: 2, p: '', pt: 'noun', kind: 'word' } as SlimToken];
    fresh.contentJa = 'wa';
    await tagSegments(TestDataSource, [fresh]);
    expect(await matchesOf(fresh.id)).toEqual([{ point: 'wa', b: 0, e: 2, len: 2 }]);
  });

  it('skips points that were never imported', async () => {
    const report = await tagGrammar(TestDataSource, [point('nai')], { all: true });

    expect(report.points).toEqual([]);
  });
});

describe('grammarIndex', () => {
  it('lists a level by unit, lessons only, with the lesson count per level', async () => {
    const index = await grammarIndex(TestDataSource, 'N5');

    expect(index.levels).toEqual([{ level: 'N5', points: 3 }]);
    expect(index.units).toEqual([
      {
        number: 1,
        title: 'Saying what something is',
        points: [
          {
            slug: 'desu',
            pattern: 'desu',
            meaning: 'desu meaning',
            order: 1,
            sentences: 0,
            search: true,
            searchSlug: 'desu',
          },
          {
            slug: 'da',
            pattern: 'da',
            meaning: 'to be (plain)',
            order: 2,
            sentences: 0,
            search: true,
            searchSlug: 'da',
          },
        ],
      },
      {
        number: 2,
        title: 'Particles',
        points: [
          { slug: 'wa', pattern: 'wa', meaning: 'wa meaning', order: 1, sentences: 0, search: true, searchSlug: 'wa' },
        ],
      },
    ]);
  });

  it('gives a lesson that does not search the point it searches as, for the search filter', async () => {
    await importGrammar(
      TestDataSource,
      [
        ...POINTS.slice(0, 2),
        point('wa', { unit: 2, order: 1, search: false, searchAs: 'te-iru' }),
        POINTS[3] as GrammarPoint,
      ],
      UNITS,
    );

    const index = await grammarIndex(TestDataSource, 'N5');

    expect(index.units[1]?.points[0]).toMatchObject({ slug: 'wa', search: false, searchSlug: 'te-iru' });
  });

  it('answers an empty level with no units', async () => {
    expect((await grammarIndex(TestDataSource, 'N1')).units).toEqual([]);
  });
});

describe('grammarLesson', () => {
  it('gives the lesson with its unit, neighbours and the linked lessons that exist', async () => {
    const lesson = await grammarLesson(TestDataSource, 'da');

    expect(lesson).toMatchObject({
      slug: 'da',
      level: 'N5',
      unit: { number: 1, title: 'Saying what something is', size: 2 },
      order: 2,
      searchSlug: 'da',
      sentences: 0,
      previous: { slug: 'desu', pattern: 'desu' },
      next: { slug: 'wa', pattern: 'wa' },
      existing: ['desu'],
    });
    expect(lesson?.picks.scenes).toEqual([]);
  });

  it('opens the search of the point it searches as', async () => {
    await importGrammar(
      TestDataSource,
      [...POINTS.slice(0, 3), point('te-iru', { search: false, searchAs: 'wa', unit: 2, order: 2 })],
      UNITS,
    );

    expect((await grammarLesson(TestDataSource, 'te-iru'))?.searchSlug).toBe('wa');
  });

  it('is null for an unknown slug and for a search-only point', async () => {
    expect(await grammarLesson(TestDataSource, 'nope')).toBeNull();
    expect(await grammarLesson(TestDataSource, 'te-iru')).toBeNull();
  });
});
