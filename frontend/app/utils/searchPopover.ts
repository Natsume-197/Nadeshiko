import type { SearchableGrammarPoint } from '~/utils/grammar';
import { MAX_GRAMMAR_FILTERS } from '~/utils/routes';

/**
 * Pure state and query helpers for the contextual search popover (`InputSegment.vue` + `SearchCommandMenu.vue`).
 * Keeps operator detection, query rewriting, grammar catalog filtering, and row availability testable without DOM.
 */

export type SearchOperatorKind = 'exact' | 'contains' | 'exclude' | 'grammar';

export interface SearchFilterOption {
  kind: SearchOperatorKind;
  enabled: boolean;
  active: boolean;
  /** Preview text shown when the reader already typed a term (e.g. `"食べる"`). */
  preview?: string;
}

/** Explicit boolean syntax where leading-`-` hoisting is disabled by `queryNegation.ts`. */
const BOOLEAN_SYNTAX = /[()!]|\|\||&&|(?:^|\s)(?:AND|OR|NOT)(?:\s|$)/;

/** Detect a single phrase already wrapped in straight or curly double quotes. */
export function isExactWrapped(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 2) return false;
  const normalized = trimmed.replace(/[\u201C\u201D]/g, '"');
  if (!normalized.startsWith('"') || !normalized.endsWith('"')) return false;
  return !normalized.slice(1, -1).includes('"');
}

/** Strip outer quotes if wrapped as a single exact phrase. */
export function unwrapExact(raw: string): string {
  const trimmed = raw.trim();
  if (!isExactWrapped(trimmed)) return trimmed;
  return trimmed.slice(1, -1);
}

/**
 * Whether appending `-term` will actually exclude terms in the backend. Matches `queryNegation.ts`: requires at
 * least one positive token and no explicit boolean operators (`AND`/`OR`/`NOT`/parentheses).
 */
export function canExcludeQuery(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || BOOLEAN_SYNTAX.test(trimmed)) return false;

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  return tokens.some((token) => !token.startsWith('-'));
}

/**
 * Apply the Exact operator to the current box text.
 * - Empty box: insert `""` with caret inside, keep focus for typing.
 * - Already exact: unwrap quotes and submit.
 * - Normal text: wrap in straight quotes and submit immediately.
 */
export function applyExactToQuery(raw: string): { query: string; cursor: number; submit: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) return { query: '""', cursor: 1, submit: false };
  if (isExactWrapped(trimmed)) {
    const next = unwrapExact(trimmed);
    return { query: next, cursor: next.length, submit: true };
  }
  const clean = trimmed.replaceAll('"', '');
  const next = `"${clean}"`;
  return { query: next, cursor: next.length, submit: true };
}

/** Append ` -` so the reader can immediately type the word to exclude. */
export function applyExcludeToQuery(raw: string): { query: string; cursor: number; submit: boolean } {
  const trimmedEnd = raw.replace(/\s+$/, '');
  if (!trimmedEnd) return { query: '', cursor: 0, submit: false };
  if (trimmedEnd.endsWith(' -') || trimmedEnd === '-') {
    return { query: trimmedEnd, cursor: trimmedEnd.length, submit: false };
  }
  const next = `${trimmedEnd} -`;
  return { query: next, cursor: next.length, submit: false };
}

export interface TypedGrammarPrefix {
  active: boolean;
  /** The text typed after `grammar:` (used to filter the grammar submenu). */
  filter: string;
  /** The rest of the query outside the `grammar:...` token, preserved when a point is picked. */
  baseQuery: string;
}

const GRAMMAR_PREFIX_RE = /(?:^|\s)grammar:([^\s]*)$/i;

/** Detect when the reader types `grammar:` (optionally followed by a level, pattern, romaji, or meaning). */
export function extractGrammarTypedPrefix(raw: string): TypedGrammarPrefix {
  const match = GRAMMAR_PREFIX_RE.exec(raw);
  if (!match) return { active: false, filter: '', baseQuery: raw };

  const tokenStart = match.index;
  const baseQuery = raw.slice(0, tokenStart).trimEnd();
  return {
    active: true,
    filter: match[1] ?? '',
    baseQuery,
  };
}

export type TypedOperatorHint = 'exact' | 'contains' | 'exclude' | 'grammar' | null;

/** Detect an operator prefix the reader is actively typing so the popover can focus on it and hide history noise. */
export function detectTypedOperator(raw: string): TypedOperatorHint {
  if (extractGrammarTypedPrefix(raw).active) return 'grammar';
  const trimmed = raw.trimStart();
  if (!trimmed) return null;
  if (trimmed.startsWith('"') || trimmed.startsWith('\u201C')) return 'exact';
  if (trimmed.startsWith('*') || trimmed.startsWith('＊')) return 'contains';
  if (/(?:^|\s)-[^\s]*$/.test(raw)) return 'exclude';
  return null;
}

/** Build the 4 contextual filter rows shown in the top half of the search popover. */
export function buildFilterOptions(context: {
  query: string;
  matchMode: 'CONTAINS' | null;
  grammarSlugs: readonly string[];
}): SearchFilterOption[] {
  const trimmed = context.query.trim();
  const isContains = context.matchMode === 'CONTAINS';
  const isExact = isExactWrapped(trimmed);
  const canExclude = canExcludeQuery(trimmed);
  const hasGrammar = context.grammarSlugs.length > 0;
  const grammarFull = context.grammarSlugs.length >= MAX_GRAMMAR_FILTERS;

  const exactOption: SearchFilterOption = {
    kind: 'exact',
    // Exact and Contains are opposite match modes; disable Exact while Contains chip is active.
    enabled: !isContains,
    active: isExact,
    ...(trimmed && !isExact ? { preview: `"${trimmed.replaceAll('"', '')}"` } : {}),
  };

  const containsOption: SearchFilterOption = {
    kind: 'contains',
    enabled: true,
    active: isContains,
    ...(trimmed && !isContains ? { preview: unwrapExact(trimmed) } : {}),
  };

  const excludeOption: SearchFilterOption = {
    kind: 'exclude',
    enabled: canExclude,
    active: /(?:^|\s)-[^\s]+/.test(trimmed),
    ...(trimmed && canExclude ? { preview: `${trimmed} -…` } : {}),
  };

  const grammarOption: SearchFilterOption = {
    kind: 'grammar',
    enabled: !grammarFull || hasGrammar,
    active: hasGrammar,
  };

  return [exactOption, containsOption, excludeOption, grammarOption];
}

const stripWave = (text: string): string => text.replace(/[〜～~]/g, '');

/**
 * Filter searchable grammar points by level (`n5`, `n4`, …), Japanese pattern (`てもいい`, `なければならない`),
 * lesson name, romaji slug (`te-mo-ii` or `temoii`), or English meaning (`must`, `because`).
 * Typing `n5` narrows the dropdown to N5 points without running a level-wide corpus search.
 */
export function filterGrammarCatalog(
  points: readonly SearchableGrammarPoint[],
  rawFilter: string,
): SearchableGrammarPoint[] {
  const needle = stripWave(rawFilter.trim()).toLowerCase();
  if (!needle) return [...points];
  const compactNeedle = needle.replace(/[-\s]/g, '');

  const scored: Array<{ point: SearchableGrammarPoint; rank: number }> = [];

  for (const point of points) {
    const levelLower = point.level.toLowerCase();
    const patternClean = stripWave(point.pattern).toLowerCase();
    const nameLower = point.name.toLowerCase();
    const slugLower = point.slug.toLowerCase();
    const slugCompact = slugLower.replace(/-/g, '');
    const meaningLower = point.meaning.toLowerCase();

    let rank = -1;
    if (levelLower === needle) {
      rank = 0;
    } else if (
      nameLower.startsWith(needle) ||
      patternClean.startsWith(needle) ||
      slugLower.startsWith(needle) ||
      slugCompact.startsWith(compactNeedle)
    ) {
      rank = 1;
    } else if (meaningLower.startsWith(needle)) {
      rank = 2;
    } else if (
      nameLower.includes(needle) ||
      patternClean.includes(needle) ||
      slugLower.includes(needle) ||
      slugCompact.includes(compactNeedle) ||
      meaningLower.includes(needle) ||
      levelLower.startsWith(needle)
    ) {
      rank = 3;
    }

    if (rank >= 0) scored.push({ point, rank });
  }

  return scored.sort((a, b) => a.rank - b.rank).map((entry) => entry.point);
}

/** ARIA option id for filter and grammar rows so `aria-activedescendant` stays unique across sections. */
export const SEARCH_COMMAND_LISTBOX_ID = 'search-command-listbox';
export const filterOptionId = (kind: SearchOperatorKind) => `search-filter-${kind}`;
export const grammarOptionId = (slug: string) => `search-grammar-${slug}`;
