import { createHash } from 'node:crypto';
import type { DataSource } from 'typeorm';
import type { SlimToken } from '@app/models/Segment';
import type { GrammarLessonText, GrammarLevel, GrammarPoint, GrammarUnit } from './loadPoints';
import { matchRule } from './matcher';
import { type Candidate, type LessonPicks, pickSentences } from './pickSentences';

/*
 * The grammar tables (task 57): importing the YAML points, tagging the served sentences with each point's rule, and
 * the two reads the site makes (the index of a level, one lesson).
 */

const levelNumber = (level: GrammarLevel) => Number(level.slice(1));
const levelName = (n: number) => `N${n}` as GrammarLevel;

/** A rule's identity: re-tag a point only when this changes. */
export const ruleHash = (point: GrammarPoint): string =>
  createHash('sha256').update(JSON.stringify(point.patterns)).digest('hex').slice(0, 16);

export interface ImportReport {
  points: number;
  units: number;
  removed: string[];
  ruleChanged: string[];
}

/** Replace the units and upsert the points; points no longer in the files are deleted with their matches. */
export async function importGrammar(
  ds: DataSource,
  points: GrammarPoint[],
  units: GrammarUnit[],
  { dryRun = false } = {},
): Promise<ImportReport> {
  const existing: Array<{ slug: string; rule_hash: string }> = await ds.query(
    'select slug, rule_hash from grammar.point',
  );
  const before = new Map(existing.map((r) => [r.slug, r.rule_hash]));
  const slugs = new Set(points.map((p) => p.slug));
  const report: ImportReport = {
    points: points.length,
    units: units.length,
    removed: existing.map((r) => r.slug).filter((s) => !slugs.has(s)),
    ruleChanged: points.filter((p) => before.get(p.slug) !== ruleHash(p)).map((p) => p.slug),
  };
  if (dryRun) return report;

  await ds.transaction(async (tx) => {
    await tx.query('delete from grammar.unit');
    for (const unit of units) {
      await tx.query('insert into grammar.unit (level, number, title) values ($1, $2, $3)', [
        levelNumber(unit.level),
        unit.number,
        unit.title,
      ]);
    }
    if (report.removed.length > 0) {
      await tx.query('delete from grammar.point where slug = any($1)', [report.removed]);
    }
    for (const p of points) {
      await tx.query(
        `insert into grammar.point
           (slug, level, unit, ord, pattern, lesson, search, search_as, examples, pinned, hidden, text, rule, rule_hash,
            updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, now())
         on conflict (slug) do update set
           level = excluded.level, unit = excluded.unit, ord = excluded.ord, pattern = excluded.pattern,
           lesson = excluded.lesson, search = excluded.search, search_as = excluded.search_as,
           examples = excluded.examples, pinned = excluded.pinned, hidden = excluded.hidden, text = excluded.text,
           rule = excluded.rule, rule_hash = excluded.rule_hash, updated_at = now()`,
        [
          p.slug,
          levelNumber(p.level),
          p.unit,
          p.order,
          p.pattern,
          p.lesson,
          p.search,
          p.searchAs ?? null,
          p.examples,
          p.pinned,
          p.hidden,
          p.text ? JSON.stringify(p.text) : null,
          JSON.stringify(p.patterns),
          ruleHash(p),
        ],
      );
    }
  });
  return report;
}

export interface TagReport {
  points: string[];
  sentences: number;
  matches: number;
}

/**
 * Run the rules of the points whose rule changed since they were last tagged (or `slugs`, or every point with
 * `all`) over every served sentence, and replace their matches. Read in pages of 5,000 sentences.
 */
export async function tagGrammar(
  ds: DataSource,
  points: GrammarPoint[],
  { all = false, slugs, onPage }: { all?: boolean; slugs?: string[]; onPage?: (done: number) => void } = {},
): Promise<TagReport> {
  const state: Array<{ slug: string; rule_hash: string; tagged_hash: string | null }> = await ds.query(
    'select slug, rule_hash, tagged_hash from grammar.point',
  );
  const stale = new Set(state.filter((r) => r.rule_hash !== r.tagged_hash).map((r) => r.slug));
  const imported = new Set(state.map((r) => r.slug));
  const todo = points.filter(
    (p) => imported.has(p.slug) && (all || (slugs ? slugs.includes(p.slug) : stale.has(p.slug))),
  );
  const report: TagReport = { points: todo.map((p) => p.slug), sentences: 0, matches: 0 };
  if (todo.length === 0) return report;

  await ds.query('delete from grammar.segment_match where point = any($1)', [report.points]);
  let lastId = 0;
  for (;;) {
    const rows: Array<{ id: number; tokens: SlimToken[] }> = await ds.query(
      `select id, tokens from "Segment" where status = 'ACTIVE' and tokens is not null and id > $1
        order by id limit 5000`,
      [lastId],
    );
    if (rows.length === 0) break;
    const point: string[] = [];
    const segment: number[] = [];
    const begin: number[] = [];
    const end: number[] = [];
    for (const row of rows) {
      for (const p of todo) {
        for (const m of matchRule(row.tokens, p)) {
          point.push(p.slug);
          segment.push(row.id);
          begin.push(m.b);
          end.push(m.e);
        }
      }
    }
    if (point.length > 0) {
      await ds.query(
        `insert into grammar.segment_match (point, segment_id, b, e)
         select * from unnest($1::text[], $2::int[], $3::smallint[], $4::smallint[])
         on conflict do nothing`,
        [point, segment, begin, end],
      );
    }
    report.sentences += rows.length;
    report.matches += point.length;
    lastId = rows[rows.length - 1]?.id ?? lastId;
    onPage?.(report.sentences);
  }
  await ds.query('update grammar.point set tagged_hash = rule_hash, tagged_at = now() where slug = any($1)', [
    report.points,
  ]);
  return report;
}

export interface GrammarIndexPoint {
  slug: string;
  pattern: string;
  meaning: string;
  order: number;
  sentences: number;
}

export interface GrammarIndex {
  level: GrammarLevel;
  levels: Array<{ level: GrammarLevel; points: number }>;
  units: Array<{ number: number; title: string; points: GrammarIndexPoint[] }>;
}

/** Sentences matched per point, served ones only. */
async function sentenceCounts(ds: DataSource, slugs: string[]): Promise<Map<string, number>> {
  if (slugs.length === 0) return new Map();
  const rows: Array<{ point: string; n: string }> = await ds.query(
    `select m.point, count(distinct m.segment_id) as n
       from grammar.segment_match m join "Segment" s on s.id = m.segment_id
      where m.point = any($1) and s.status = 'ACTIVE'
      group by m.point`,
    [slugs],
  );
  return new Map(rows.map((r) => [r.point, Number(r.n)]));
}

/** One level's lessons, by unit, with how many sentences each matches. */
export async function grammarIndex(ds: DataSource, level: GrammarLevel): Promise<GrammarIndex> {
  const levels: Array<{ level: number; n: string }> = await ds.query(
    'select level, count(*) as n from grammar.point where lesson group by level order by level desc',
  );
  const units: Array<{ number: number; title: string }> = await ds.query(
    'select number, title from grammar.unit where level = $1 order by number',
    [levelNumber(level)],
  );
  const points: Array<{ slug: string; pattern: string; unit: number; ord: number; text: GrammarLessonText }> =
    await ds.query(
      `select slug, pattern, unit, ord, text from grammar.point
        where level = $1 and lesson order by unit, ord`,
      [levelNumber(level)],
    );
  const counts = await sentenceCounts(
    ds,
    points.map((p) => p.slug),
  );
  return {
    level,
    levels: levels.map((l) => ({ level: levelName(l.level), points: Number(l.n) })),
    units: units.map((u) => ({
      number: u.number,
      title: u.title,
      points: points
        .filter((p) => p.unit === u.number)
        .map((p) => ({
          slug: p.slug,
          pattern: p.pattern,
          meaning: p.text?.meaning ?? '',
          order: p.ord,
          sentences: counts.get(p.slug) ?? 0,
        })),
    })),
  };
}

export interface GrammarLessonRow {
  slug: string;
  level: GrammarLevel;
  unit: { number: number; title: string; size: number };
  order: number;
  pattern: string;
  search: boolean;
  /** The point whose matches "every sentence" opens: this one, or the one it searches as. */
  searchSlug: string;
  sentences: number;
  text: GrammarLessonText;
  previous: { slug: string; pattern: string } | null;
  next: { slug: string; pattern: string } | null;
  /** Which linked points exist as lessons, so the page links only those. */
  existing: string[];
  picks: LessonPicks;
}

const CANDIDATES_SQL = `
  select m.segment_id, s.public_id, s.media_id, s.content, m.b, m.e
    from grammar.segment_match m
    join "Segment" s on s.id = m.segment_id
    join "Media" md on md.id = s.media_id
   where m.point = $1 and s.status = 'ACTIVE' and s.content_rating = 'SAFE'
     and md.category <> 'AUDIOBOOK' and not (s.public_id = any($2))`;

type CandidateRow = { segment_id: number; public_id: string; media_id: number; content: string; b: number; e: number };

/**
 * Candidates for a lesson: safe sentences with a scene (no audiobooks). The 4,000 shortest, plus for each `find` the
 * 60 shortest it fits, so a rare form is not lost among thousands of common ones. Pinned sentences always come.
 */
async function lessonCandidates(
  ds: DataSource,
  slug: string,
  hidden: string[],
  finds: string[],
  pinned: string[],
): Promise<Candidate[]> {
  const batches: CandidateRow[][] = await Promise.all([
    ds.query(`${CANDIDATES_SQL} order by length(s.content), s.id limit 4000`, [slug, hidden]),
    ...finds.map((find) =>
      // Postgres reads the expressions we write (classes, alternation, anchors) like JavaScript does.
      ds.query(`${CANDIDATES_SQL} and s.content ~ $3 order by length(s.content), s.id limit 60`, [slug, hidden, find]),
    ),
    pinned.length > 0
      ? ds.query(`${CANDIDATES_SQL} and s.public_id = any($3)`, [slug, hidden, pinned])
      : Promise.resolve([]),
  ]);
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const r of batches.flat()) {
    const key = `${r.segment_id}:${r.b}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      segmentId: r.segment_id,
      publicId: r.public_id,
      mediaId: r.media_id,
      content: r.content,
      b: r.b,
      e: r.e,
    });
  }
  return out;
}

/** Every `find` of a lesson. */
const findsOf = (text: GrammarLessonText): string[] => [
  ...text.structure.standard.flatMap((r) => (r.find ? [r.find] : [])),
  ...text.structure.formal.flatMap((r) => (r.find ? [r.find] : [])),
  ...text.usage.flatMap((b) => b.examples),
];

/** One lesson, or null when there is none by that slug. */
export async function grammarLesson(ds: DataSource, slug: string): Promise<GrammarLessonRow | null> {
  const [point]: Array<{
    slug: string;
    level: number;
    unit: number;
    ord: number;
    pattern: string;
    lesson: boolean;
    search: boolean;
    search_as: string | null;
    examples: 'auto' | 'pinned';
    pinned: string[];
    hidden: string[];
    text: GrammarLessonText | null;
  }> = await ds.query('select * from grammar.point where slug = $1', [slug]);
  if (!point?.lesson || !point.text) return null;

  const siblings: Array<{ slug: string; pattern: string; unit: number; ord: number }> = await ds.query(
    'select slug, pattern, unit, ord from grammar.point where level = $1 and lesson order by unit, ord',
    [point.level],
  );
  const at = siblings.findIndex((s) => s.slug === slug);
  const [unit]: Array<{ title: string }> = await ds.query(
    'select title from grammar.unit where level = $1 and number = $2',
    [point.level, point.unit],
  );
  const linked = [...point.text.synonyms, ...point.text.related].map((l) => l.slug);
  const existing: Array<{ slug: string }> = linked.length
    ? await ds.query('select slug from grammar.point where slug = any($1) and lesson', [linked])
    : [];
  const searchSlug = point.search ? point.slug : (point.search_as ?? point.slug);
  const counts = await sentenceCounts(ds, [searchSlug]);
  const candidates = await lessonCandidates(ds, slug, point.hidden, findsOf(point.text), point.pinned);
  const toSibling = (s: { slug: string; pattern: string } | undefined) =>
    s ? { slug: s.slug, pattern: s.pattern } : null;

  return {
    slug: point.slug,
    level: levelName(point.level),
    unit: {
      number: point.unit,
      title: unit?.title ?? '',
      size: siblings.filter((s) => s.unit === point.unit).length,
    },
    order: point.ord,
    pattern: point.pattern,
    search: point.search,
    searchSlug,
    sentences: counts.get(searchSlug) ?? 0,
    text: point.text,
    previous: toSibling(siblings[at - 1]),
    next: toSibling(siblings[at + 1]),
    existing: existing.map((e) => e.slug),
    picks: pickSentences(point.text, candidates, {
      pinned: point.pinned,
      pinnedOnly: point.examples === 'pinned',
    }),
  };
}
