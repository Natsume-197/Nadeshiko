import type { SearchableGrammarPoint } from '~/utils/grammar';

/**
 * Pure state and query helpers for the search bar's typed operators (`InputSegment.vue` + `SearchCommandMenu.vue`).
 *
 * Every filter is a `key:value` token the reader can type, or insert from the menu and see typed out: `exact:食べる`,
 * `contains:糊`, `exclude:車`, `grammar:te-iru`. On commit (Enter, Tab or a space) a token turns into what the search
 * already understands -- quotes, `?match=contains`, `-word`, `?grammar=` -- so the URL and the backend never see the
 * typed syntax. The older spellings (`"…"`, `-word`) keep working on their own.
 */

export type SearchOperatorKind = 'exact' | 'contains' | 'exclude' | 'grammar';

/**
 * The typed keys, in the order the menu lists them. The menu always shows the English key; the aliases are accepted
 * when typed, so a Spanish or Japanese reader's guess works too.
 */
export const SEARCH_OPERATORS: ReadonlyArray<{ kind: SearchOperatorKind; aliases: readonly string[] }> = [
  { kind: 'exact', aliases: ['exacta', 'exacto', '完全一致'] },
  { kind: 'contains', aliases: ['contiene', '含む'] },
  { kind: 'exclude', aliases: ['excluir', '除外'] },
  { kind: 'grammar', aliases: ['gramatica', 'gramática', '文法'] },
];

/** One hue per key, shared by the menu's pill and the bar's chip so the two read as the same thing. */
export const OPERATOR_HUES: Record<SearchOperatorKind, string> = {
  exact: '#3fa673',
  contains: '#3e8bd6',
  exclude: '#e5677a',
  grammar: '#a07ae0',
};

const KIND_BY_NAME = new Map<string, SearchOperatorKind>(
  SEARCH_OPERATORS.flatMap(({ kind, aliases }) =>
    [kind, ...aliases].map((name) => [name.toLowerCase(), kind] as const),
  ),
);

/** Latin names only: a partial `文` is far more likely the start of a search than of `文法:`. */
const PARTIAL_NAMES = [...KIND_BY_NAME.entries()].filter(([name]) => /^[a-zá-ú]+$/.test(name));

export function operatorForName(name: string): SearchOperatorKind | null {
  return KIND_BY_NAME.get(name.toLowerCase()) ?? null;
}

/**
 * A typed key, with a leading `-` read as "rule this out". Only `grammar` takes it (`-grammar:から`): a phrase or a
 * word is excluded with `exclude:` already, and Contains has no opposite.
 */
export function parseOperatorName(name: string): { kind: SearchOperatorKind; negated: boolean } | null {
  if (name.startsWith('-')) {
    return operatorForName(name.slice(1)) === 'grammar' ? { kind: 'grammar', negated: true } : null;
  }
  const kind = operatorForName(name);
  return kind ? { kind, negated: false } : null;
}

/** The key as a chip or pill shows it: `-grammar` for a ruled-out point. */
export const operatorLabel = (kind: SearchOperatorKind, negated = false): string => `${negated ? '-' : ''}${kind}`;

export interface SearchFilterOption {
  kind: SearchOperatorKind;
  enabled: boolean;
  active: boolean;
}

/** Explicit boolean syntax where leading-`-` hoisting is disabled by `queryNegation.ts`. */
const BOOLEAN_SYNTAX = /[()!]|\|\||&&|(?:^|\s)(?:AND|OR|NOT)(?:\s|$)/;

/** Detect a single phrase already wrapped in straight or curly double quotes. */
export function isExactWrapped(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 2) return false;
  const normalized = trimmed.replace(/[“”]/g, '"');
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
  return tokens.some((token) => !token.startsWith('-') && !OPERATOR_TOKEN.test(token));
}

/** A whole `key:value` token; the colon may be the full-width `：` a Japanese IME types. */
const OPERATOR_TOKEN = /^([^\s:："]+)[:：]("[^"]*"?|\S*)$/u;
/** The token the caret sits at the end of. Quoted values may hold spaces (`exact:"食べ る"`). */
const TRAILING_OPERATOR = /(^|\s)([^\s:："]+)[:：]("[^"]*"?|\S*)$/u;

export interface TrailingOperator {
  kind: SearchOperatorKind;
  /** `-grammar:`: the point picked is ruled out rather than required. */
  negated: boolean;
  /** What follows the colon, as typed. */
  value: string;
  /** The box's text before the token, trailing space removed. */
  before: string;
}

/** The `key:value` token being typed at the end of the box, if its key is one of ours. */
export function readTrailingOperator(raw: string): TrailingOperator | null {
  const match = TRAILING_OPERATOR.exec(raw);
  if (!match) return null;
  const parsed = parseOperatorName(match[2] ?? '');
  if (!parsed) return null;
  return { ...parsed, value: match[3] ?? '', before: raw.slice(0, match.index).trimEnd() };
}

/**
 * Operators whose key starts with the word being typed at the end of the box (`gr` → `grammar`, `ex` → `exact`,
 * `exclude`), or null when that word is not the start of a key.
 */
export function suggestOperators(raw: string): SearchOperatorKind[] | null {
  const match = /(?:^|\s)([^\s:："-]+)$/u.exec(raw);
  const partial = match?.[1]?.toLowerCase();
  if (!partial) return null;
  const kinds = new Set<SearchOperatorKind>();
  for (const [name, kind] of PARTIAL_NAMES) {
    if (name.startsWith(partial)) kinds.add(kind);
  }
  if (kinds.size === 0) return null;
  return SEARCH_OPERATORS.map((op) => op.kind).filter((kind) => kinds.has(kind));
}

const stripQuotes = (value: string): string => value.replace(/^"|"$/g, '').replaceAll('"', '');

/**
 * An applied filter, shown as a `key: value` chip in the bar. The box keeps only the free text; everything a filter
 * means lives here, and the search query is rebuilt from both (`buildSearchTerm`) when the reader searches.
 * A `grammar` value is a slug once it is a chip.
 */
export interface SearchToken {
  kind: SearchOperatorKind;
  value: string;
  /** A `-grammar:` chip: sentences with this point are left out. */
  negated?: boolean;
}

const sameToken = (a: SearchToken, b: SearchToken): boolean =>
  a.kind === b.kind && a.value === b.value && Boolean(a.negated) === Boolean(b.negated);

/** A typed value as its chip holds it: no quotes, and no leading `-` on an exclusion. */
export function cleanOperatorValue(kind: SearchOperatorKind, value: string): string {
  const clean = stripQuotes(value).trim();
  return kind === 'exclude' ? clean.replace(/^-+/, '') : clean;
}

/**
 * Lift every `key:value` token out of typed text, wherever it sits: what Enter does, so a pasted or fully typed
 * `食べる grammar:te-iru exclude:車` works the same as one built up from the menu. Unknown `key:` words, and keys with
 * no value yet, stay in the text.
 */
export function extractOperatorTokens(raw: string): { plain: string; tokens: SearchToken[] } {
  const tokens: SearchToken[] = [];
  const plain = raw
    .replace(/(^|\s)([^\s:："]+)[:：]("[^"]*"?|\S*)/gu, (whole, lead: string, name: string, value: string) => {
      const parsed = parseOperatorName(name);
      if (!parsed) return whole;
      const clean = cleanOperatorValue(parsed.kind, value);
      if (clean) tokens.push({ kind: parsed.kind, value: clean, ...(parsed.negated ? { negated: true } : {}) });
      return lead;
    })
    .replace(/\s+/g, ' ')
    .trim();
  return { plain, tokens };
}

/**
 * Read a search the URL carries back into chips: `"…"` phrases become `exact`, leading-`-` words `exclude`,
 * `?match=contains` a `contains` chip holding the words, and `?grammar=` one chip per point. A query written with
 * explicit boolean syntax stays text as it is, since its quotes and minuses mean something else there.
 */
export function parseSearchState(
  term: string,
  matchMode: 'CONTAINS' | null,
  grammar: readonly string[],
  grammarExclude: readonly string[] = [],
): { plain: string; tokens: SearchToken[] } {
  const tokens: SearchToken[] = [];
  let rest = term;
  if (!BOOLEAN_SYNTAX.test(term)) {
    rest = rest.replace(/(^|\s)[“"]([^"“”]+)[”"](?=\s|$)/gu, (_whole, lead: string, phrase: string) => {
      tokens.push({ kind: 'exact', value: phrase.trim() });
      return lead;
    });
    rest = rest.replace(/(^|\s)-([^\s-]\S*)/gu, (_whole, lead: string, word: string) => {
      tokens.push({ kind: 'exclude', value: word });
      return lead;
    });
  }
  rest = rest.replace(/\s+/g, ' ').trim();
  if (matchMode === 'CONTAINS') {
    tokens.unshift({ kind: 'contains', value: rest });
    rest = '';
  }
  tokens.push(...grammar.map((slug) => ({ kind: 'grammar' as const, value: slug })));
  tokens.push(...grammarExclude.map((slug) => ({ kind: 'grammar' as const, value: slug, negated: true })));
  return { plain: rest, tokens };
}

/** A chip as the text it came from (`exact:"て いる"`, `-grammar:te-iru`): what editing it puts back in the box. */
export function tokenAsText(token: SearchToken): string {
  const value = /\s/.test(token.value) ? `"${token.value}"` : token.value;
  return `${operatorLabel(token.kind, token.negated)}:${value}`;
}

/**
 * A whole search as the bar's typed syntax (`食べる exact:"て いる" grammar:te-iru`): how a recent search is stored, on
 * this device and in the account's history, so running it again brings its chips back. It needs no new column, and a
 * reader reading their history sees the search the way they would type it.
 */
export function searchStateToText(plain: string, tokens: readonly SearchToken[]): string {
  return [plain.trim(), ...tokens.map(tokenAsText)].filter(Boolean).join(' ');
}

/**
 * The search a stored text stands for: its `key:value` tokens as chips, and the older spellings a search recorded
 * before chips (`"…"`, `-word`) as their chips too. A grammar value there is already a slug.
 */
export function searchTextToState(text: string): { plain: string; tokens: SearchToken[] } {
  const typed = extractOperatorTokens(text);
  const spelled = parseSearchState(typed.plain, null, []);
  return { plain: spelled.plain, tokens: [...spelled.tokens, ...typed.tokens] };
}

/** The search the chips and the free text stand for, as the URL carries it. */
export function buildSearchTerm(
  plain: string,
  tokens: readonly SearchToken[],
): { term: string; contains: boolean; grammar: string[]; grammarExclude: string[] } {
  const contains = tokens.find((token) => token.kind === 'contains');
  const of = (kind: SearchOperatorKind, negated = false) =>
    tokens.filter((token) => token.kind === kind && Boolean(token.negated) === negated).map((token) => token.value);
  const term = [
    contains?.value,
    plain.trim(),
    ...of('exact').map((phrase) => `"${phrase}"`),
    ...of('exclude').map((word) => `-${word}`),
  ]
    .filter(Boolean)
    .join(' ');
  return { term, contains: Boolean(contains), grammar: of('grammar'), grammarExclude: of('grammar', true) };
}

/**
 * Add a chip the way the bar does: Exact and Contains are opposite match modes, so either one replaces the other
 * (Contains' words go back to the text), Contains is one chip, and the rest only add what is not there yet.
 */
export function addSearchToken(
  plain: string,
  tokens: readonly SearchToken[],
  token: SearchToken,
): { plain: string; tokens: SearchToken[] } {
  let nextPlain = plain;
  let next = [...tokens];
  if (token.kind === 'exact') {
    const contains = next.find((item) => item.kind === 'contains');
    if (contains) nextPlain = [contains.value, nextPlain].filter(Boolean).join(' ');
    next = next.filter((item) => item.kind !== 'contains');
  }
  if (token.kind === 'contains') {
    next = next.filter((item) => item.kind !== 'contains' && item.kind !== 'exact');
    return { plain: nextPlain, tokens: [token, ...next] };
  }
  if (token.kind === 'grammar') {
    // A point is either required or ruled out: the newer chip replaces its opposite (both would answer nothing).
    next = next.filter(
      (item) =>
        !(item.kind === 'grammar' && item.value === token.value && Boolean(item.negated) !== Boolean(token.negated)),
    );
  }
  if (next.some((item) => sameToken(item, token))) return { plain: nextPlain, tokens: next };
  return { plain: nextPlain, tokens: [...next, token] };
}

/**
 * What picking a key from the menu does to the box: types the key out, so the reader sees the syntax they could have
 * typed. A half-typed key (`gr`) is completed. `exact:` and `contains:` take the word just typed as their value
 * (`食べる` → `exact:食べる`); `exclude:` and `grammar:` start a new token after it.
 */
export function insertOperator(raw: string, kind: SearchOperatorKind): string {
  let base = raw;
  if (suggestOperators(raw)) base = raw.replace(/[^\s:："-]+$/u, '');
  base = base.trimEnd();

  if (kind === 'exact' || kind === 'contains') {
    const last = /(^|\s)([^\s:：]+)$/u.exec(base);
    const word = last?.[2];
    if (word && !word.startsWith('-') && !OPERATOR_TOKEN.test(word)) {
      const head = base.slice(0, base.length - word.length);
      return `${head}${kind}:${kind === 'contains' ? unwrapExact(word) : word}`;
    }
  }
  return base ? `${base} ${kind}:` : `${kind}:`;
}

/** The four filter rows of the menu: all of them, or the ones whose key matches what is being typed. */
export function buildFilterOptions(context: { query: string; tokens: readonly SearchToken[] }): SearchFilterOption[] {
  const suggested = suggestOperators(context.query);
  const base = suggested ? context.query.replace(/[^\s:："-]+$/u, '') : context.query;
  const trimmed = base.trim();
  const count = (kind: SearchOperatorKind) => context.tokens.filter((token) => token.kind === kind).length;
  const isContains = count('contains') > 0;
  const grammarCount = count('grammar');
  // An exclusion needs something to exclude from: a typed word, a phrase or the Contains words.
  const hasPositive =
    canExcludeQuery(trimmed) ||
    context.tokens.some((token) => (token.kind === 'exact' || token.kind === 'contains') && token.value);

  const options: SearchFilterOption[] = [
    // Exact and Contains are opposite match modes; Exact waits until Contains is turned off.
    { kind: 'exact', enabled: !isContains, active: count('exact') > 0 || isExactWrapped(trimmed) },
    { kind: 'contains', enabled: true, active: isContains },
    // The type-a-word-first rule is the backend's (`queryNegation.ts`); a menu that offered it anyway would hide
    // every sentence.
    { kind: 'exclude', enabled: hasPositive, active: count('exclude') > 0 },
    // Always open: at the limit its list still lets the reader swap or remove a point.
    { kind: 'grammar', enabled: true, active: grammarCount > 0 },
  ];
  return suggested ? options.filter((option) => suggested.includes(option.kind)) : options;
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

/**
 * The point a typed `grammar:` value names, as the slug to filter by: one whose slug, the slug it searches as, name
 * or pattern is exactly that value, or else the only point the value narrows the catalog to. Null when it names none
 * or several (`grammar:n5`), which the menu then lists to pick from.
 */
export function resolveGrammarValue(points: readonly SearchableGrammarPoint[], rawValue: string): string | null {
  const value = stripWave(rawValue.trim()).toLowerCase();
  if (!value) return null;
  const exact = points.find(
    (point) =>
      point.slug.toLowerCase() === value ||
      point.searchSlug.toLowerCase() === value ||
      point.name.toLowerCase() === value ||
      stripWave(point.pattern).toLowerCase() === value,
  );
  if (exact) return exact.searchSlug;
  const narrowed = filterGrammarCatalog(points, value);
  const slugs = new Set(narrowed.map((point) => point.searchSlug));
  return slugs.size === 1 ? (narrowed[0]?.searchSlug ?? null) : null;
}

/** ARIA option id for filter and grammar rows so `aria-activedescendant` stays unique across sections. */
export const SEARCH_COMMAND_LISTBOX_ID = 'search-command-listbox';
export const filterOptionId = (kind: SearchOperatorKind) => `search-filter-${kind}`;
export const grammarOptionId = (slug: string) => `search-grammar-${slug}`;
