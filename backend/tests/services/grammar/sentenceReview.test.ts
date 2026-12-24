import { BASIC_GRAMMAR, BUILT_FROM } from '@brigadasos/nadeshiko-shared/grammarPanel';
import { describe, expect, it } from 'vitest';
import { loadGrammarPoints } from '@app/services/grammar/loadPoints';
import { describeShare, reviewSheet, scoreReview } from '@app/services/grammar/sentenceReview';

const points = loadGrammarPoints();
const sheet = reviewSheet(
  [
    {
      publicId: 'aaaaaaaaaaaa',
      text: '歌が上手なだけでなく、\n踊っている',
      translation: 'Not only does she sing well, she dances',
      matches: [
        { slug: 'ga-subject', b: 1, e: 2 },
        { slug: 'dake', b: 5, e: 7 },
        { slug: 'dake-de-naku', b: 5, e: 10 },
        { slug: 'te-iru', b: 12, e: 17 },
      ],
    },
    { publicId: 'bbbbbbbbbbbb', text: '行きたい', translation: '', matches: [{ slug: 'tai', b: 0, e: 4 }] },
  ],
  points,
);
const [header, ...rows] = sheet
  .trimEnd()
  .split('\n')
  .map((line) => line.split('\t'));

const graded = (...verdicts: string[]) =>
  [header, ...rows.map((row, i) => [...row.slice(0, 8), verdicts[i] ?? ''])]
    .map((row) => (row ?? []).join('\t'))
    .join('\r\n');

describe('grammar review sheet', () => {
  it('has the lines the panel lists, the basics apart and the pieces of a longer point left out', () => {
    expect(rows.map((row) => [row[1], row[3], row[6]])).toEqual([
      ['歌【が】上手なだけでなく、 踊っている', 'が', 'basic'],
      ['歌が上手な【だけでなく】、 踊っている', '〜だけでなく', 'first'],
      ['歌が上手なだけでなく、 【踊っている】', '〜ている', 'first'],
      ['【行きたい】', '〜たい', 'first'],
    ]);
    // Both senses, as the panel prints them: the rule cannot tell ① from ②.
    expect(rows[2]?.[4]).toContain('; ');
  });

  it('counts lines, points and whole sentences, and leaves out what was not graded', () => {
    expect(scoreReview(graded('y', 'y', 'n', 'Sí'))).toEqual({
      first: { right: 2, graded: 3 },
      basic: { right: 1, graded: 1 },
      sentences: { right: 1, graded: 2 },
      points: [{ slug: 'te-iru', right: 0, graded: 1 }],
    });
    expect(scoreReview(graded('', 'y', '?', 'y')).sentences).toEqual({ right: 1, graded: 1 });
    expect(() => scoreReview('a\tb\n1\t2')).toThrow('no "sentence_id" column');
  });

  it('says how sure a share is', () => {
    expect(describeShare({ right: 97, graded: 100 })).toBe('97 of 100 (97.0 %, 95 % between 91.5 and 99.0)');
    expect(describeShare({ right: 0, graded: 0 })).toBe('nothing graded');
  });
});

describe('the panel’s lists of points', () => {
  it('fold away only N5 points that exist, and not the ones readers look for', () => {
    const n5 = points.filter((point) => point.level === 'N5').map((point) => point.slug);
    expect([...BASIC_GRAMMAR].filter((slug) => !n5.includes(slug))).toEqual([]);
    for (const wanted of ['te-iru', 'tai', 'nagara', 'te-mo-ii']) expect(BASIC_GRAMMAR.has(wanted)).toBe(false);
    for (const everywhere of ['wa-topic', 'wo', 'da', 'ta-past']) expect(BASIC_GRAMMAR.has(everywhere)).toBe(true);
  });

  it('name only searchable points as pieces of longer ones', () => {
    const searchable = new Set(points.filter((point) => point.search).map((point) => point.slug));
    const named = Object.entries(BUILT_FROM).flatMap(([point, parts]) => [point, ...parts]);
    expect(named.filter((slug) => !searchable.has(slug))).toEqual([]);
  });
});
