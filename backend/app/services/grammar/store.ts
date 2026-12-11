import { createHash } from 'node:crypto';
import type { DataSource } from 'typeorm';
import type { SlimToken } from '@app/models/Segment';
import type { GrammarLessonText, GrammarLevel, GrammarPoint, GrammarUnit } from './loadPoints';
import { type CompiledGrammarMatcher, compileGrammarRules, MATCHER_VERSION } from './matcher';
import { type Candidate, type LessonPicks, pickSentences } from './pickSentences';

/*
 * The grammar tables (task 57): importing the YAML points, tagging the served sentences with each point's rule, and
 * the two reads the site makes (the index of a level, one lesson).
 */

const levelNumber = (level: GrammarLevel) => (level === 'NON_JLPT' ? 0 : Number(level.slice(1)));
const levelName = (n: number): GrammarLevel => (n === 0 ? 'NON_JLPT' : (`N${n}` as GrammarLevel));

/** A rule's identity: re-tag a point only when this changes. */
export const ruleHash = (point: GrammarPoint): string =>
  createHash('sha256')
    .update(`v${MATCHER_VERSION}:${JSON.stringify(point.patterns)}`)
    .digest('hex')
    .slice(0, 16);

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
           (slug, level, unit, ord, pattern, meaning, lesson, search, search_as, examples, pinned, hidden, text, rule,
            rule_hash, updated_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, now())
         on conflict (slug) do update set
           level = excluded.level, unit = excluded.unit, ord = excluded.ord, pattern = excluded.pattern,
           meaning = excluded.meaning, lesson = excluded.lesson, search = excluded.search,
           search_as = excluded.search_as, examples = excluded.examples, pinned = excluded.pinned,
           hidden = excluded.hidden, text = excluded.text, rule = excluded.rule, rule_hash = excluded.rule_hash,
           updated_at = now(),
           picks = case
             when grammar.point.text is distinct from excluded.text or grammar.point.pinned is distinct from excluded.pinned
               or grammar.point.hidden is distinct from excluded.hidden
               or grammar.point.examples is distinct from excluded.examples
             then null else grammar.point.picks end`,
        [
          p.slug,
          levelNumber(p.level),
          p.unit,
          p.order,
          p.pattern,
          p.meaning,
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
 * `all`) over every served sentence, and replace their matches. Read in pages of 5,000 sentences. Each match keeps
 * its sentence's length and each point how many sentences it matched, so the site reads both without counting.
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
  const counts = new Map(todo.map((p) => [p.slug, 0]));
  const matcher = compileGrammarRules(todo);
  let lastId = 0;
  for (;;) {
    const rows: Array<{ id: number; tokens: SlimToken[]; len: number }> = await ds.query(
      `select id, tokens, least(char_length(content), 32767) as len from "Segment"
        where status = 'ACTIVE' and tokens is not null and id > $1
        order by id limit 5000`,
      [lastId],
    );
    if (rows.length === 0) break;
    const point: string[] = [];
    const segment: number[] = [];
    const begin: number[] = [];
    const end: number[] = [];
    const length: number[] = [];
    for (const row of rows) {
      let lastSlug = '';
      for (const m of matcher.match(row.tokens)) {
        if (m.slug !== lastSlug) {
          counts.set(m.slug, (counts.get(m.slug) ?? 0) + 1);
          lastSlug = m.slug;
        }
        point.push(m.slug);
        segment.push(row.id);
        begin.push(m.b);
        end.push(m.e);
        length.push(row.len);
      }
    }
    if (point.length > 0) {
      await ds.query(
        `insert into grammar.segment_match (point, segment_id, b, e, len)
         select * from unnest($1::text[], $2::int[], $3::smallint[], $4::smallint[], $5::smallint[])
         on conflict do nothing`,
        [point, segment, begin, end, length],
      );
    }
    report.sentences += rows.length;
    report.matches += point.length;
    lastId = rows[rows.length - 1]?.id ?? lastId;
    onPage?.(report.sentences);
  }
  await ds.query(
    `update grammar.point p set tagged_hash = rule_hash, tagged_at = now(), sentences = c.n, picks = null
       from unnest($1::text[], $2::int[]) as c (slug, n)
      where p.slug = c.slug`,
    [[...counts.keys()], [...counts.values()]],
  );
  // Choose the re-tagged lessons' sentences now, so no reader waits for it.
  const lessons: PointRow[] = await ds.query(
    'select * from grammar.point where slug = any($1) and lesson and text is not null',
    [report.points],
  );
  for (const lesson of lessons) {
    if (lesson.text) await storedPicks(ds, { ...lesson, text: lesson.text });
  }
  return report;
}

/**
 * Re-tag only the segments whose tokens changed since `since` (recorded in `"SegmentTokenChange"` by `tokens:reparse`).
 * Keeps `grammar.segment_match`, `grammar.point.sentences`, and affected lesson picks identical to a full `--all` pass
 * while skipping the ~93% of segments whose tokens were unchanged.
 */
export async function tagChangedSegments(
  ds: DataSource,
  points: GrammarPoint[],
  since: Date,
  { onPage }: { onPage?: (done: number) => void } = {},
): Promise<TagReport> {
  const state: Array<{ slug: string }> = await ds.query('select slug from grammar.point');
  const imported = new Set(state.map((r) => r.slug));
  const todo = points.filter((p) => imported.has(p.slug));
  const report: TagReport = { points: [], sentences: 0, matches: 0 };
  if (todo.length === 0) return report;

  const matcher = compileGrammarRules(todo);
  const touchedSlugs = new Set<string>();
  let lastId = 0;

  for (;;) {
    const rows: Array<{ id: number; status: string; tokens: SlimToken[] | null; len: number }> = await ds.query(
      `select s.id, s.status, s.tokens, least(char_length(s.content), 32767) as len
         from "SegmentTokenChange" c
         join "Segment" s on s.id = c.segment_id
        where c.changed_at >= $1 and c.segment_id > $2
        order by c.segment_id
        limit 5000`,
      [since, lastId],
    );
    if (rows.length === 0) break;

    const ids = rows.map((r) => r.id);
    const oldRows: Array<{ point: string }> = await ds.query(
      'select distinct point from grammar.segment_match where segment_id = any($1)',
      [ids],
    );
    for (const r of oldRows) touchedSlugs.add(r.point);

    await ds.query('delete from grammar.segment_match where segment_id = any($1)', [ids]);

    const point: string[] = [];
    const segment: number[] = [];
    const begin: number[] = [];
    const end: number[] = [];
    const length: number[] = [];
    for (const row of rows) {
      if (row.status !== 'ACTIVE' || !row.tokens?.length) continue;
      for (const m of matcher.match(row.tokens)) {
        touchedSlugs.add(m.slug);
        point.push(m.slug);
        segment.push(row.id);
        begin.push(m.b);
        end.push(m.e);
        length.push(row.len);
      }
    }
    if (point.length > 0) {
      await ds.query(
        `insert into grammar.segment_match (point, segment_id, b, e, len)
         select * from unnest($1::text[], $2::int[], $3::smallint[], $4::smallint[], $5::smallint[])
         on conflict do nothing`,
        [point, segment, begin, end, length],
      );
    }
    report.sentences += rows.length;
    report.matches += point.length;
    lastId = rows[rows.length - 1]?.id ?? lastId;
    onPage?.(report.sentences);
  }

  const touched = [...touchedSlugs];
  report.points = touched;
  if (touched.length > 0) {
    // Recompute exact distinct-sentence counts only for the points whose matches changed (index scan on PK prefix).
    await ds.query(
      `with target as (select unnest($1::text[]) as slug),
            counts as (
              select m.point as slug, count(distinct m.segment_id)::int as n
                from grammar.segment_match m
               where m.point = any($1)
               group by m.point
            )
       update grammar.point p
          set sentences = coalesce(c.n, 0), tagged_at = now(), picks = null
         from target t
         left join counts c on c.slug = t.slug
        where p.slug = t.slug`,
      [touched],
    );
    const lessons: PointRow[] = await ds.query(
      'select * from grammar.point where slug = any($1) and lesson and text is not null',
      [touched],
    );
    for (const lesson of lessons) {
      if (lesson.text) await storedPicks(ds, { ...lesson, text: lesson.text });
    }
  }
  return report;
}

/** The imported rules, read once a minute at most: indexing tags every batch with them, and they change only on import. */
const RULES_TTL_MS = 60_000;
let rulesCache: { at: number; count: number; matcher: CompiledGrammarMatcher } | null = null;

async function importedMatcher(ds: DataSource): Promise<{ count: number; matcher: CompiledGrammarMatcher }> {
  if (rulesCache && Date.now() - rulesCache.at < RULES_TTL_MS) {
    return { count: rulesCache.count, matcher: rulesCache.matcher };
  }
  const rows: Array<{ slug: string; rule: GrammarPoint['patterns'] }> = await ds.query(
    'select slug, rule from grammar.point order by slug',
  );
  const rules = rows.map((row) => ({ slug: row.slug, patterns: row.rule }) as GrammarPoint);
  const matcher = compileGrammarRules(rules);
  rulesCache = { at: Date.now(), count: rules.length, matcher };
  return { count: rules.length, matcher };
}

/** Forget the cached rules, for tests that import between taggings. */
export function resetImportedRulesCache(): void {
  rulesCache = null;
}

/**
 * Tag the given sentences with every imported point, replacing what they had: what indexing does to a sentence it
 * writes, so an upload or an edit is in the grammar filters and lessons' candidates as soon as it is searchable.
 * Without it a new title matched nothing until someone ran `grammar:tag --all`, which by default only re-tags the
 * points whose rule changed. A sentence that is no longer served, or has no tokens yet, is left with no matches.
 *
 * Point totals (`grammar.point.sentences`) are not recounted here, per batch of 100; the next `grammar:tag` does.
 */
export async function tagSegments(
  ds: DataSource,
  segments: ReadonlyArray<{ id: number; status: string; tokens?: SlimToken[] | null; contentJa: string }>,
): Promise<number> {
  if (segments.length === 0) return 0;
  const { count, matcher } = await importedMatcher(ds);
  if (count === 0) return 0;

  await ds.query('delete from grammar.segment_match where segment_id = any($1)', [segments.map((s) => s.id)]);

  const point: string[] = [];
  const segment: number[] = [];
  const begin: number[] = [];
  const end: number[] = [];
  const length: number[] = [];
  for (const row of segments) {
    if (row.status !== 'ACTIVE' || !row.tokens?.length) continue;
    // `char_length`, as `tagGrammar` stores it: code points, not UTF-16 units.
    const len = Math.min([...row.contentJa].length, 32767);
    for (const m of matcher.match(row.tokens)) {
      point.push(m.slug);
      segment.push(row.id);
      begin.push(m.b);
      end.push(m.e);
      length.push(len);
    }
  }
  if (point.length > 0) {
    await ds.query(
      `insert into grammar.segment_match (point, segment_id, b, e, len)
       select * from unnest($1::text[], $2::int[], $3::smallint[], $4::smallint[], $5::smallint[])
       on conflict do nothing`,
      [point, segment, begin, end, length],
    );
  }
  return point.length;
}

export interface GrammarIndexPoint {
  slug: string;
  pattern: string;
  meaning: string;
  order: number;
  sentences: number;
  search: boolean;
  searchSlug: string;
}

export interface GrammarIndex {
  level: GrammarLevel;
  levels: Array<{ level: GrammarLevel; points: number }>;
  units: Array<{ number: number; title: string; points: GrammarIndexPoint[] }>;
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
  const points: Array<{
    slug: string;
    pattern: string;
    unit: number;
    ord: number;
    text: GrammarLessonText;
    sentences: number;
    search: boolean;
    search_as: string | null;
  }> = await ds.query(
    `select slug, pattern, unit, ord, text, sentences, search, search_as from grammar.point
      where level = $1 and lesson order by unit, ord`,
    [levelNumber(level)],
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
          sentences: p.sentences,
          search: p.search,
          searchSlug: searchSlugOf(p),
        })),
    })),
  };
}

export interface GrammarSearchablePoint {
  slug: string;
  searchSlug: string;
  pattern: string;
  meaning: string;
  level: GrammarLevel;
  sentences: number;
}

/**
 * Every grammar point a search can be filtered by across all levels (N5–N1 and Non-JLPT):
 * - Lesson points that search on their own or via a searchable `search_as` target (preserving 〜ている ① / ②).
 * - Search-only points (`lesson = false`, `search = true`) that are not merely a hidden `search_as` parent of lessons
 *   (so `te-iru` is not duplicated alongside 〜ている ① / ②, while N4–N1 and Non-JLPT search-only points appear).
 */
export async function searchableGrammarPoints(ds: DataSource): Promise<GrammarSearchablePoint[]> {
  const rows: Array<{
    slug: string;
    search_slug: string;
    pattern: string;
    meaning: string;
    level: number;
    sentences: number;
  }> = await ds.query(`
    select
      p.slug,
      case when p.search then p.slug else coalesce(p.search_as, p.slug) end as search_slug,
      p.pattern,
      case when p.meaning <> '' then p.meaning else coalesce(p.text->>'meaning', '') end as meaning,
      p.level,
      coalesce(target.sentences, p.sentences) as sentences
    from grammar.point p
    left join grammar.point target on target.slug = p.search_as
    where
      (p.lesson and (p.search or (p.search_as is not null and target.search)))
      or (
        not p.lesson
        and p.search
        and not exists (
          select 1 from grammar.point child where child.search_as = p.slug and child.lesson
        )
      )
    order by p.level desc, p.unit asc, p.ord asc
  `);
  return rows.map((row) => ({
    slug: row.slug,
    searchSlug: row.search_slug,
    pattern: row.pattern,
    meaning: row.meaning,
    level: levelName(row.level),
    sentences: Number(row.sentences ?? 0),
  }));
}

/**
 * The point whose matches stand for this one in search: itself when its rule is precise enough (`search`), else the
 * point it searches as. `search_as` only means something on a point that does not search on its own -- 〜ている ①
 * and ② cannot be told apart from the verb alone, so both search as their parent `te-iru`.
 */
export function searchSlugOf(point: { slug: string; search: boolean; search_as: string | null }): string {
  return point.search ? point.slug : (point.search_as ?? point.slug);
}

/**
 * Validate grammar filter slugs against `grammar.point`: a searchable point stands for itself, a point that searches
 * as another resolves to that one (when it is searchable), and the result is deduplicated. Unknown slugs, and points
 * that neither search nor search as a searchable point, are reported separately so callers can reject them with a 400.
 */
export async function resolveSearchableGrammarSlugs(
  ds: DataSource,
  slugs: readonly string[],
): Promise<{ resolved: string[]; unknown: string[]; nonSearchable: string[] }> {
  const unique = [...new Set(slugs.map((s) => s.trim()).filter(Boolean))];
  if (unique.length === 0) return { resolved: [], unknown: [], nonSearchable: [] };

  // The asked-for points and every point one of them searches as, in one read.
  const rows: Array<{ slug: string; search: boolean; search_as: string | null }> = await ds.query(
    `select slug, search, search_as from grammar.point
      where slug = any($1) or slug in (select search_as from grammar.point where slug = any($1))`,
    [unique],
  );
  const bySlug = new Map(rows.map((r) => [r.slug, r]));
  const resolved = new Set<string>();
  const unknown: string[] = [];
  const nonSearchable: string[] = [];

  for (const slug of unique) {
    const row = bySlug.get(slug);
    if (!row) {
      unknown.push(slug);
      continue;
    }
    const target = bySlug.get(searchSlugOf(row));
    if (!target?.search) {
      nonSearchable.push(slug);
      continue;
    }
    resolved.add(target.slug);
  }

  return { resolved: [...resolved], unknown, nonSearchable };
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

/** How many of a point's shortest sentences a lesson reads: enough for its `find`s, cheap at any corpus size. */
const CANDIDATE_POOL = 20_000;
const SHORTEST = 4000;
const PER_FIND = 60;

type CandidateRow = { segment_id: number; public_id: string; media_id: number; content: string; b: number; e: number };

/**
 * Candidates for a lesson: safe sentences with a scene (no audiobooks). From the point's shortest sentences, read in
 * order through the length index: the 4,000 shortest, plus for each `find` the 60 shortest it fits, so a rare form is
 * not lost among thousands of common ones. Pinned sentences always come.
 */
async function lessonCandidates(
  ds: DataSource,
  slug: string,
  hidden: string[],
  finds: string[],
  pinned: string[],
): Promise<Candidate[]> {
  const [pool, pinnedRows]: CandidateRow[][] = await Promise.all([
    ds.query(`${CANDIDATES_SQL} order by m.len, m.segment_id limit ${CANDIDATE_POOL}`, [slug, hidden]),
    pinned.length > 0
      ? ds.query(`${CANDIDATES_SQL} and s.public_id = any($3)`, [slug, hidden, pinned])
      : Promise.resolve([]),
  ]);
  const batches: CandidateRow[][] = [
    (pool ?? []).slice(0, SHORTEST),
    ...finds.map((find) => {
      const fits = new RegExp(find, 'u');
      return (pool ?? []).filter((r) => fits.test(r.content)).slice(0, PER_FIND);
    }),
    pinnedRows ?? [],
  ];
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

type PointRow = {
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
  picks: LessonPicks | null;
};

/** A lesson's chosen sentences: the stored ones, or chosen now and stored for the next reader. */
async function storedPicks(ds: DataSource, point: PointRow & { text: GrammarLessonText }): Promise<LessonPicks> {
  if (point.picks) return point.picks;
  const candidates = await lessonCandidates(ds, point.slug, point.hidden, findsOf(point.text), point.pinned);
  const picks = pickSentences(point.text, candidates, {
    pinned: point.pinned,
    pinnedOnly: point.examples === 'pinned',
  });
  await ds.query('update grammar.point set picks = $2 where slug = $1', [point.slug, JSON.stringify(picks)]);
  return picks;
}

/** One lesson, or null when there is none by that slug. */
export async function grammarLesson(ds: DataSource, slug: string): Promise<GrammarLessonRow | null> {
  const [point]: PointRow[] = await ds.query('select * from grammar.point where slug = $1', [slug]);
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
  const searchSlug = searchSlugOf(point);
  const [counted]: Array<{ sentences: number }> = await ds.query(
    'select sentences from grammar.point where slug = $1',
    [searchSlug],
  );
  const picks = await storedPicks(ds, { ...point, text: point.text });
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
    sentences: counted?.sentences ?? 0,
    text: point.text,
    previous: toSibling(siblings[at - 1]),
    next: toSibling(siblings[at + 1]),
    existing: existing.map((e) => e.slug),
    picks,
  };
}
