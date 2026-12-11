import type { SlimToken } from '@app/models/Segment';

/*
 * Grammar point matcher (task 57): finds grammar points in a sentence from the tokens our parser already stored, with
 * no new parse. A rule is a list of alternative patterns; a pattern is a sequence of token tests, optionally with
 * gaps, plus tests on the token right before or after the match.
 */

type OneOrMany = string | string[];

/** Conditions on one token. Every field given must hold; `anyOf` holds when one of its tests does. */
export interface TokenTest {
  /** Surface equals one of. */
  s?: OneOrMany;
  /** Surface matches this regular expression. */
  sRe?: string;
  /** Surface equals dictionary form (`d`) plus one of these suffixes (`大切な` with `d: 大切` matches `suffix: な`). */
  suffix?: OneOrMany;
  /** Dictionary form (`d`) equals one of. */
  d?: OneOrMany;
  /** Lemma: the inflection's base when there is one (行動している → 行動する), else `d`. */
  lemma?: OneOrMany;
  /** Short POS tag (`pt`: verb, noun, adj, aux, prt, exp…) equals one of. */
  pt?: OneOrMany;
  /** Token kind (word, inflected, function, expression, compound…) equals one of. */
  kind?: OneOrMany;
  /** Reading (`r`, katakana) equals one of. */
  r?: OneOrMany;
  /** Reading matches this regular expression. */
  rRe?: string;
  /** Some inflection label starts with one of these (`desiderative` matches `desiderative (〜たい)`). */
  label?: OneOrMany;
  /** The outermost inflection label starts with one of these. */
  outer?: OneOrMany;
  /** These labels appear consecutively, outermost first (`[volitional, polite]` for 〜ましょう). */
  labelSeq?: string[];
  anyOf?: TokenTest[];
  not?: TokenTest;
}

/** A step of a pattern: a token test (skippable when `optional`), or a gap of up to `gap` tokens that never crosses a
 * sentence end. */
export type Step = (TokenTest & { optional?: boolean }) | { gap: number };

export interface Pattern {
  seq: Step[];
  /** The token right before the match must pass (no token there fails). */
  before?: TokenTest;
  /** The token right before the match must not pass (no token there is fine). */
  notBefore?: TokenTest;
  after?: TokenTest;
  notAfter?: TokenTest;
  /** No other token in the same clause (bounded by sentence ends) outside the match may pass. */
  notInClause?: TokenTest;
}

export interface GrammarRule {
  slug: string;
  patterns: Pattern[];
}

export interface GrammarMatch {
  slug: string;
  /** Character offsets in the sentence, as the token offsets (`b`, `e`). */
  b: number;
  e: number;
}

/** Bump whenever matcher semantics change so `grammar:tag` re-tags points whose YAML did not change. */
export const MATCHER_VERSION = 3;

const SENTENCE_END = /^[。．！？!?]+$/;

const asList = (value: OneOrMany): string[] => (Array.isArray(value) ? value : [value]);
const oneOf = (value: string | undefined, wanted: OneOrMany | undefined): boolean =>
  wanted === undefined || (value !== undefined && asList(wanted).includes(value));
const startsWithOneOf = (value: string, wanted: OneOrMany): boolean => asList(wanted).some((w) => value.startsWith(w));

function matchesPt(token: SlimToken, wanted: OneOrMany | undefined): boolean {
  if (wanted === undefined) return true;
  const list = asList(wanted);
  if (token.pt && list.includes(token.pt)) return true;
  // Multi-word expressions from the parser frequently arrive with empty/missing `pt` (even as `kind: 'word'`)
  // or `pt: 'noun'` while rules ask for `pt: 'exp'`. Allow `kind: 'expression'` or missing `pt` to satisfy `pt: 'exp'`.
  if (list.includes('exp') && (token.kind === 'expression' || !token.pt)) {
    return true;
  }
  return false;
}

const regexCache = new Map<string, RegExp>();
function regex(source: string): RegExp {
  let compiled = regexCache.get(source);
  if (!compiled) {
    compiled = new RegExp(source, 'u');
    regexCache.set(source, compiled);
  }
  return compiled;
}

export function lemmaOf(token: SlimToken): string {
  return token.inflection?.base || token.d;
}

export function testToken(token: SlimToken, test: TokenTest): boolean {
  if (!oneOf(token.s, test.s)) return false;
  if (test.sRe !== undefined && !regex(test.sRe).test(token.s)) return false;
  if (test.suffix !== undefined && !asList(test.suffix).some((suf) => token.s === `${token.d}${suf}`)) return false;
  if (!oneOf(token.d, test.d)) return false;
  if (!oneOf(lemmaOf(token), test.lemma)) return false;
  if (!matchesPt(token, test.pt)) return false;
  if (!oneOf(token.kind, test.kind)) return false;
  if (!oneOf(token.r, test.r)) return false;
  if (test.rRe !== undefined && !regex(test.rRe).test(token.r ?? '')) return false;
  const labels = token.inflection?.labels ?? [];
  if (test.label !== undefined && !labels.some((l) => startsWithOneOf(l, test.label as OneOrMany))) return false;
  if (test.outer !== undefined && !(labels[0] !== undefined && startsWithOneOf(labels[0], test.outer))) return false;
  if (test.labelSeq !== undefined && !hasLabelSequence(labels, test.labelSeq)) return false;
  if (test.anyOf !== undefined && !test.anyOf.some((t) => testToken(token, t))) return false;
  if (test.not !== undefined && testToken(token, test.not)) return false;
  return true;
}

function hasLabelSequence(labels: readonly string[], seq: readonly string[]): boolean {
  if (seq.length === 0) return true;
  for (let i = 0; i + seq.length <= labels.length; i++) {
    if (seq.every((want, j) => labels[i + j]?.startsWith(want))) return true;
  }
  return false;
}

/** Tokens the rules see: symbols dropped, except sentence ends, which gaps may not cross. */
export function ruleTokens(tokens: readonly SlimToken[]): SlimToken[] {
  return tokens.filter((t) => t.kind !== 'symbol' || SENTENCE_END.test(t.s));
}

const isGap = (step: Step): step is { gap: number } => 'gap' in step;

/** Maximum concatenated literal strings derived from a slice of steps when matching a parser-merged token. */
const MAX_MERGED_LITERALS = 64;

/**
 * Literal surface/dictionary/lemma candidates for a step that can participate in a parser-merged token.
 * Returns `null` if the step has morphological or negative constraints that string concatenation cannot preserve.
 */
function mergeableLiterals(step: Step): string[] | null {
  if (isGap(step)) return null;
  if (
    step.sRe !== undefined ||
    step.suffix !== undefined ||
    step.r !== undefined ||
    step.rRe !== undefined ||
    step.label !== undefined ||
    step.outer !== undefined ||
    step.labelSeq !== undefined ||
    step.anyOf !== undefined ||
    step.not !== undefined
  ) {
    return null;
  }
  const out = new Set<string>();
  // Respect the most specific literal constraint: when a step constrains surface `s` (e.g. `s: あれ, lemma: ある`),
  // never widen it with dictionary/lemma forms like `ある`.
  if (step.s !== undefined) {
    for (const v of asList(step.s)) if (v) out.add(v);
  } else if (step.d !== undefined) {
    for (const v of asList(step.d)) if (v) out.add(v);
  } else if (step.lemma !== undefined) {
    for (const v of asList(step.lemma)) if (v) out.add(v);
  }
  return out.size > 0 ? [...out] : null;
}

/**
 * Check whether a single parser-merged token (`恐れがある`, `だけでなく`, `おかげで`, `ては`, …) matches
 * `k >= 2` consecutive literal steps starting at `seq[0]`, returning all step counts `k` that matched.
 */
function mergedStepCounts(token: SlimToken, seq: readonly Step[]): number[] {
  if (seq.length < 2) return [];
  const lemma = lemmaOf(token);
  const candidates = [token.s, token.d, lemma].filter((v): v is string => Boolean(v && v.length >= 2));
  if (candidates.length === 0) return [];

  const firstLits = mergeableLiterals(seq[0]!);
  if (!firstLits) return [];
  // Fast exit: at least one candidate form of the token must begin with one of step 0's literals.
  let prefixes = firstLits.filter((lit) => candidates.some((c) => c.startsWith(lit)));
  if (prefixes.length === 0) return [];

  const matchedCounts: number[] = [];
  for (let k = 1; k < seq.length; k++) {
    const step = seq[k]!;
    const stepLits = mergeableLiterals(step);
    if (!stepLits) break;
    const isOptional = !isGap(step) && Boolean(step.optional);
    const nextPrefixes: string[] = isOptional ? [...prefixes] : [];
    let matchedHere = false;
    for (const prefix of prefixes) {
      for (const lit of stepLits) {
        const joined = prefix + lit;
        if (candidates.includes(joined)) {
          // Guard against short 2-char ordinary nouns (e.g. かな) matching two merged particles.
          if (token.kind !== 'word' || joined.length >= 3) {
            matchedHere = true;
          }
        }
        if (
          nextPrefixes.length < MAX_MERGED_LITERALS &&
          candidates.some((c) => c.length > joined.length && c.startsWith(joined))
        ) {
          nextPrefixes.push(joined);
        }
      }
    }
    if (matchedHere) matchedCounts.push(k + 1);
    if (nextPrefixes.length === 0) break;
    prefixes = nextPrefixes;
  }
  return matchedCounts;
}

function hasOtherInClause(
  tokens: readonly SlimToken[],
  matchStart: number,
  matchEnd: number,
  test: TokenTest,
): boolean {
  for (let j = matchStart - 1; j >= 0; j--) {
    const tok = tokens[j]!;
    if (tok.kind === 'symbol' && SENTENCE_END.test(tok.s)) break;
    if (tok.kind !== 'symbol' && testToken(tok, test)) return true;
  }
  for (let j = matchEnd; j < tokens.length; j++) {
    const tok = tokens[j]!;
    if (tok.kind === 'symbol' && SENTENCE_END.test(tok.s)) break;
    if (tok.kind !== 'symbol' && testToken(tok, test)) return true;
  }
  return false;
}

/** End index (exclusive) of every way `seq` matches starting at `start`. */
function matchSeq(tokens: readonly SlimToken[], seq: readonly Step[], start: number): number[] {
  const [step, ...rest] = seq;
  if (step === undefined) return [start];
  if (isGap(step)) {
    const ends: number[] = [];
    for (let skip = 0; skip <= step.gap; skip++) {
      const at = start + skip;
      if (at > tokens.length) break;
      if (skip > 0 && SENTENCE_END.test(tokens[at - 1]?.s ?? '')) break;
      ends.push(...matchSeq(tokens, rest, at));
    }
    return ends;
  }
  const skipped = step.optional ? matchSeq(tokens, rest, start) : [];
  const token = tokens[start];
  if (!token || token.kind === 'symbol') return skipped;
  const ends: number[] = [];
  if (testToken(token, step)) {
    ends.push(...matchSeq(tokens, rest, start + 1));
  }
  for (const consumed of mergedStepCounts(token, seq)) {
    ends.push(...matchSeq(tokens, seq.slice(consumed), start + 1));
  }
  return ends.length > 0 ? [...ends, ...skipped] : skipped;
}

export function matchRule(allTokens: readonly SlimToken[], rule: GrammarRule): GrammarMatch[] {
  const tokens = ruleTokens(allTokens);
  const matches: GrammarMatch[] = [];
  let coveredUntil = -1;
  for (let i = 0; i < tokens.length; i++) {
    const first = tokens[i];
    if (!first || first.b < coveredUntil) continue;
    for (const pattern of rule.patterns) {
      const ends = matchSeq(tokens, pattern.seq, i);
      // Shortest match: a gap matches as little as it can.
      const end = ends.length > 0 ? Math.min(...ends) : -1;
      const last = tokens[end - 1];
      if (end <= i || !last) continue;
      const prev = tokens[i - 1];
      const next = tokens[end];
      if (pattern.before && !(prev && testToken(prev, pattern.before))) continue;
      if (pattern.notBefore && prev && testToken(prev, pattern.notBefore)) continue;
      if (pattern.after && !(next && testToken(next, pattern.after))) continue;
      if (pattern.notAfter && next && testToken(next, pattern.notAfter)) continue;
      if (pattern.notInClause && hasOtherInClause(tokens, i, end, pattern.notInClause)) continue;
      const match = { slug: rule.slug, b: first.b, e: last.e };
      matches.push(match);
      coveredUntil = match.e;
      break;
    }
  }
  return matches;
}

export function matchRules(tokens: readonly SlimToken[], rules: readonly GrammarRule[]): GrammarMatch[] {
  return rules.flatMap((rule) => matchRule(tokens, rule));
}
