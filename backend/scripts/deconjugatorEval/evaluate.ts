import { Deconjugator, type DeconjugatedForm } from '@app/services/parser/deconjugator';
import { inflectionLabels } from '@app/services/parser/labels';
import { type JunimorphCase, TENTEN_WORD_TYPE, type TentenCase, type YomitanCase } from './extract';
import type { ReferenceSourceSpec } from './sources';

export type ScopeKind = 'single-token' | 'split-token';

export interface CaseDisagreement {
  readonly key: string;
  readonly category: string;
  readonly scope: ScopeKind;
  readonly surface: string;
  readonly expected: string;
  readonly detail: string;
}

export interface SuiteSummary {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly singleTokenTotal: number;
  readonly singleTokenPassed: number;
  readonly splitTokenTotal: number;
  readonly splitTokenPassed: number;
}

export interface SuiteResult {
  readonly spec: ReferenceSourceSpec;
  readonly summary: SuiteSummary;
  readonly ledger: string;
}

/**
 * Whether a deconjugator final tag (`form.tags.at(-1)`) belongs to a Yomitan rule class.
 * Yomitan uses coarse classes (`v1`, `v1d`, `v5`, `vk`, `vs`, `vz`, `adj-i`, or `null` for unconstrained).
 */
export function matchesYomitanRule(tag: string | undefined, rule: string | null): boolean {
  if (!tag || tag.startsWith('stem')) return false;
  if (rule === null) return true;
  if (rule === 'v1' || rule === 'v1d') return tag === 'v1' || tag === 'v1-s';
  if (rule === 'v5') return tag.startsWith('v5');
  if (rule === 'vk') return tag === 'vk';
  if (rule === 'vs') return tag === 'vs' || tag.startsWith('vs-');
  if (rule === 'vz') return tag === 'vz';
  if (rule === 'adj-i') return tag === 'adj-i' || tag === 'adj-ix';
  return tag === rule;
}

/** Whether a deconjugator final tag fits any bit set in 10ten's `WordType` mask. */
export function matchesTentenWordType(tag: string | undefined, mask: number | null): boolean {
  if (!tag || tag.startsWith('stem')) return false;
  if (mask === null) return true;
  if (mask & TENTEN_WORD_TYPE.IchidanVerb && (tag === 'v1' || tag === 'v1-s')) return true;
  if (mask & TENTEN_WORD_TYPE.GodanVerb && tag.startsWith('v5')) return true;
  if (mask & TENTEN_WORD_TYPE.IAdj && (tag === 'adj-i' || tag === 'adj-ix')) return true;
  if (mask & TENTEN_WORD_TYPE.KuruVerb && tag === 'vk') return true;
  if (mask & TENTEN_WORD_TYPE.SuruVerb && (tag === 'vs' || tag === 'vs-i')) return true;
  if (mask & TENTEN_WORD_TYPE.SpecialSuruVerb && (tag === 'vs-s' || tag === 'vs-c' || tag === 'vz')) return true;
  if (mask & TENTEN_WORD_TYPE.NounVS && (tag === 'vs' || tag === 'n')) return true;
  return false;
}

/** Whether a deconjugator final tag is a real (non-stem) verb class for J-UniMorph (`V;...`). */
export function isVerbTag(tag: string | undefined): boolean {
  if (!tag || tag.startsWith('stem')) return false;
  return (
    tag === 'v1' ||
    tag === 'v1-s' ||
    tag.startsWith('v5') ||
    tag === 'vk' ||
    tag === 'vs' ||
    tag.startsWith('vs-') ||
    tag === 'vz'
  );
}

/**
 * Multi-word constructions that Nadeshiko's sentence parser intentionally leaves as separate tokens rather than
 * merging into a single inflected word. Tagged in summaries and ledgers so single-token fixes stay clearly visible.
 */
const SPLIT_YOMITAN_REASONS = new Set(['-やがる']);
const SPLIT_SURFACE_SUFFIX =
  /(?:でしょう|だろう|ですか|でした|です|なければならない|なければなりません|なくてはいけない|てはいけない|てはならない|ていい|てもいい|てほしい|て欲しい|やがる|やがった|やがって|やがれ|やがらない|になります|になった|になる|にならない|になりません)$/;

export function classifyYomitanScope(testCase: YomitanCase): ScopeKind {
  if (testCase.reasons.some((reason) => SPLIT_YOMITAN_REASONS.has(reason))) return 'split-token';
  if (SPLIT_SURFACE_SUFFIX.test(testCase.surface)) return 'split-token';
  return 'single-token';
}

export function classifyTentenScope(testCase: TentenCase): ScopeKind {
  if (testCase.block.includes('になる as respectful speech')) return 'split-token';
  if (SPLIT_SURFACE_SUFFIX.test(testCase.surface)) return 'split-token';
  return 'single-token';
}

export function classifyJunimorphScope(testCase: JunimorphCase): ScopeKind {
  const feats = new Set(testCase.features.split(';'));
  // `FORM` bundles (except `PERM` = 〜させていただく) cover circumfixes (`お〜になる`, `お〜する`, `お〜ください`)
  // and suppletive honorific/humble verbs (`おっしゃる`, `申す`); `PROSP` covers `〜だろう/でしょう`; polite
  // colloquial/desiderative forms ending in `です`/`でしょう`/`だろう` also stay separate tokens.
  if ((feats.has('FORM') && !feats.has('PERM')) || feats.has('PROSP')) return 'split-token';
  if (
    testCase.surface.endsWith('です') ||
    testCase.surface.endsWith('でしょう') ||
    testCase.surface.endsWith('だろう')
  ) {
    return 'split-token';
  }
  return 'single-token';
}

function summarizeTagMatches(forms: readonly DeconjugatedForm[], expected: string): string {
  const hits = forms.filter((f) => f.text === expected);
  if (hits.length === 0) return 'missed';
  const tags = [...new Set(hits.map((f) => f.tags.at(-1) ?? '(none)'))].sort();
  return `wrong-pos:${tags.join(',')}`;
}

function topLabelsFor(forms: readonly DeconjugatedForm[], surface: string, expected: string): string {
  const hits = forms.filter((f) => f.text === expected && f.process.length > 0);
  const shortest = hits.sort((a, b) => a.process.length - b.process.length)[0];
  if (!shortest) return '';
  const labels = inflectionLabels(shortest.process, surface);
  return labels.length > 0 ? labels.join('+') : shortest.process.join('+');
}

export function evaluateYomitan(
  spec: ReferenceSourceSpec,
  cases: readonly YomitanCase[],
  deconjugator = new Deconjugator(),
): SuiteResult {
  let passed = 0;
  let singleTokenTotal = 0;
  let singleTokenPassed = 0;
  let splitTokenTotal = 0;
  let splitTokenPassed = 0;
  const disagreements: CaseDisagreement[] = [];

  for (const testCase of cases) {
    const scope = classifyYomitanScope(testCase);
    if (scope === 'single-token') singleTokenTotal++;
    else splitTokenTotal++;

    const forms = deconjugator.deconjugate(testCase.surface);
    const isIdentity = testCase.surface === testCase.expected && testCase.reasons.length === 0;
    const matched = isIdentity
      ? forms.some((f) => f.text === testCase.expected && f.process.length === 0)
      : forms.some((f) => f.text === testCase.expected && matchesYomitanRule(f.tags.at(-1), testCase.rule));

    const ok = testCase.valid ? matched : !matched;
    if (ok) {
      passed++;
      if (scope === 'single-token') singleTokenPassed++;
      else splitTokenPassed++;
      continue;
    }

    const detail = testCase.valid
      ? `${summarizeTagMatches(forms, testCase.expected)} [want ${testCase.rule ?? 'any'}; ${testCase.reasons.join(', ')}]`
      : `false-positive [rule ${testCase.rule ?? 'any'}; got ${topLabelsFor(forms, testCase.surface, testCase.expected) || 'match'}]`;

    disagreements.push({
      key: `${testCase.category}\t${testCase.valid ? 'valid' : 'invalid'}\t${testCase.surface}\t${testCase.expected}\t${testCase.rule ?? 'null'}\t${testCase.reasons.join(',')}`,
      category: testCase.category,
      scope,
      surface: testCase.surface,
      expected: testCase.expected,
      detail,
    });
  }

  const summary: SuiteSummary = {
    total: cases.length,
    passed,
    failed: disagreements.length,
    singleTokenTotal,
    singleTokenPassed,
    splitTokenTotal,
    splitTokenPassed,
  };

  return { spec, summary, ledger: formatCaseLedger(spec, summary, disagreements) };
}

export function evaluateTenten(
  spec: ReferenceSourceSpec,
  cases: readonly TentenCase[],
  deconjugator = new Deconjugator(),
): SuiteResult {
  let passed = 0;
  let singleTokenTotal = 0;
  let singleTokenPassed = 0;
  let splitTokenTotal = 0;
  let splitTokenPassed = 0;
  const disagreements: CaseDisagreement[] = [];

  for (const testCase of cases) {
    const scope = classifyTentenScope(testCase);
    if (scope === 'single-token') singleTokenTotal++;
    else splitTokenTotal++;

    const forms = deconjugator.deconjugate(testCase.surface);
    const isIdentity = testCase.surface === testCase.expected;
    const matched = isIdentity
      ? forms.some((f) => f.text === testCase.expected && f.process.length === 0)
      : forms.some((f) => f.text === testCase.expected && matchesTentenWordType(f.tags.at(-1), testCase.wordTypeMask));

    const ok = testCase.valid ? matched : !matched;
    if (ok) {
      passed++;
      if (scope === 'single-token') singleTokenPassed++;
      else splitTokenPassed++;
      continue;
    }

    const detail = testCase.valid
      ? `${summarizeTagMatches(forms, testCase.expected)}${testCase.wordTypeMask !== null ? ` [mask ${testCase.wordTypeMask}]` : ''}`
      : `false-positive [got ${topLabelsFor(forms, testCase.surface, testCase.expected) || 'match'}]`;

    disagreements.push({
      key: `${testCase.block}\t${testCase.valid ? 'valid' : 'invalid'}\t${testCase.surface}\t${testCase.expected}\t${testCase.wordTypeMask ?? 'any'}`,
      category: testCase.block,
      scope,
      surface: testCase.surface,
      expected: testCase.expected,
      detail,
    });
  }

  const summary: SuiteSummary = {
    total: cases.length,
    passed,
    failed: disagreements.length,
    singleTokenTotal,
    singleTokenPassed,
    splitTokenTotal,
    splitTokenPassed,
  };

  return { spec, summary, ledger: formatCaseLedger(spec, summary, disagreements) };
}

interface BundleStats {
  total: number;
  failed: number;
  scope: ScopeKind;
  samples: string[];
}

const MAX_BUNDLE_SAMPLES = 3;

export function evaluateJunimorph(
  spec: ReferenceSourceSpec,
  cases: readonly JunimorphCase[],
  deconjugator = new Deconjugator(),
): SuiteResult {
  let passed = 0;
  let singleTokenTotal = 0;
  let singleTokenPassed = 0;
  let splitTokenTotal = 0;
  let splitTokenPassed = 0;
  const byBundle = new Map<string, BundleStats>();

  for (const testCase of cases) {
    const scope = classifyJunimorphScope(testCase);
    if (scope === 'single-token') singleTokenTotal++;
    else splitTokenTotal++;

    let bundle = byBundle.get(testCase.features);
    if (!bundle) {
      bundle = { total: 0, failed: 0, scope, samples: [] };
      byBundle.set(testCase.features, bundle);
    }
    bundle.total++;
    // If any row in the bundle is single-token, mark the bundle single-token so it surfaces in single-token review.
    if (scope === 'single-token') bundle.scope = 'single-token';

    const forms = deconjugator.deconjugate(testCase.surface);
    const ok =
      testCase.surface === testCase.lemma
        ? forms.some((f) => f.text === testCase.lemma && f.process.length === 0)
        : forms.some((f) => f.text === testCase.lemma && isVerbTag(f.tags.at(-1)));

    if (ok) {
      passed++;
      if (scope === 'single-token') singleTokenPassed++;
      else splitTokenPassed++;
      continue;
    }

    bundle.failed++;
    if (bundle.samples.length < MAX_BUNDLE_SAMPLES) {
      const reason = summarizeTagMatches(forms, testCase.lemma);
      bundle.samples.push(`${testCase.surface}->${testCase.lemma} (${reason})`);
    }
  }

  const summary: SuiteSummary = {
    total: cases.length,
    passed,
    failed: cases.length - passed,
    singleTokenTotal,
    singleTokenPassed,
    splitTokenTotal,
    splitTokenPassed,
  };

  return { spec, summary, ledger: formatJunimorphLedger(spec, summary, byBundle) };
}

function formatHeader(spec: ReferenceSourceSpec, summary: SuiteSummary): string[] {
  return [
    `# source: ${spec.repo}@${spec.commit} (${spec.path})`,
    `# overall: ${summary.passed}/${summary.total} passed (${summary.failed} disagreements)`,
    `# single-token: ${summary.singleTokenPassed}/${summary.singleTokenTotal} passed (${summary.singleTokenTotal - summary.singleTokenPassed} disagreements)`,
    `# split-token: ${summary.splitTokenPassed}/${summary.splitTokenTotal} passed (${summary.splitTokenTotal - summary.splitTokenPassed} disagreements)`,
  ];
}

function formatCaseLedger(
  spec: ReferenceSourceSpec,
  summary: SuiteSummary,
  disagreements: readonly CaseDisagreement[],
): string {
  const lines = [
    ...formatHeader(spec, summary),
    '# format: <scope>\\t<category>\\t<surface> -> <expected>\\t<detail>',
    '',
  ];
  const sorted = [...disagreements].sort((a, b) => a.key.localeCompare(b.key));
  for (const d of sorted) {
    lines.push(`${d.scope}\t${d.category}\t${d.surface} -> ${d.expected}\t${d.detail}`);
  }
  return `${lines.join('\n')}\n`;
}

function formatJunimorphLedger(
  spec: ReferenceSourceSpec,
  summary: SuiteSummary,
  byBundle: ReadonlyMap<string, BundleStats>,
): string {
  const lines = [...formatHeader(spec, summary), '# format: <scope>\\t<features>\\t<failed>/<total>\\t<samples>', ''];
  const entries = [...byBundle.entries()]
    .filter(([, stats]) => stats.failed > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  for (const [features, stats] of entries) {
    lines.push(`${stats.scope}\t${features}\t${stats.failed}/${stats.total}\t${stats.samples.join('; ')}`);
  }
  return `${lines.join('\n')}\n`;
}

export interface LedgerDiff {
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

/** Computes a line-level set diff of non-header ledger lines (preserving exact entry lines). */
export function diffLedger(expectedText: string, actualText: string): LedgerDiff {
  const bodyLines = (text: string) =>
    text
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter((line) => line !== '' && !line.startsWith('#'));

  const expectedCounts = new Map<string, number>();
  for (const line of bodyLines(expectedText)) expectedCounts.set(line, (expectedCounts.get(line) ?? 0) + 1);

  const actualCounts = new Map<string, number>();
  for (const line of bodyLines(actualText)) actualCounts.set(line, (actualCounts.get(line) ?? 0) + 1);

  const added: string[] = [];
  const removed: string[] = [];
  const allKeys = [...new Set([...expectedCounts.keys(), ...actualCounts.keys()])].sort();

  for (const key of allKeys) {
    const exp = expectedCounts.get(key) ?? 0;
    const act = actualCounts.get(key) ?? 0;
    if (act > exp) {
      for (let i = 0; i < act - exp; i++) added.push(key);
    } else if (exp > act) {
      for (let i = 0; i < exp - act; i++) removed.push(key);
    }
  }

  return { added, removed };
}
