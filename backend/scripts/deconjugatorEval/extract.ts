import vm from 'node:vm';

export interface YomitanCase {
  readonly category: string;
  readonly valid: boolean;
  readonly surface: string;
  readonly expected: string;
  readonly rule: string | null;
  readonly reasons: readonly string[];
}

export interface TentenCase {
  readonly block: string;
  readonly valid: boolean;
  readonly surface: string;
  readonly expected: string;
  readonly wordTypeMask: number | null;
}

export interface JunimorphCase {
  readonly lemma: string;
  readonly surface: string;
  readonly features: string;
}

/** 10ten's `WordType` bitmask values from `src/background/deinflect.ts`. */
export const TENTEN_WORD_TYPE = {
  IchidanVerb: 1 << 0,
  GodanVerb: 1 << 1,
  IAdj: 1 << 2,
  KuruVerb: 1 << 3,
  SuruVerb: 1 << 4,
  SpecialSuruVerb: 1 << 5,
  NounVS: 1 << 6,
} as const;

interface RawYomitanGroup {
  category: string;
  valid: boolean;
  tests: Array<{
    term: string;
    source: string;
    rule: string | null;
    reasons: string[] | null;
  }>;
}

/**
 * Extracts all test groups from Yomitan's `test/language/japanese-transforms.test.js`.
 * Slices the `const tests = [...];` array literal and evaluates it in an empty `node:vm` sandbox.
 */
export function extractYomitanCases(sourceText: string): YomitanCase[] {
  const startMatch = /const\s+tests\s*=\s*\[/.exec(sourceText);
  if (!startMatch) throw new Error('Could not find `const tests = [` in Yomitan test file');

  const arrayStart = startMatch.index + startMatch[0].length - 1;
  const arrayEnd = findMatchingBracket(sourceText, arrayStart, '[', ']');
  const literal = sourceText.slice(arrayStart, arrayEnd + 1);
  const groups = vm.runInNewContext(`(${literal})`, Object.create(null), { timeout: 2_000 }) as RawYomitanGroup[];

  const cases: YomitanCase[] = [];
  for (const group of groups) {
    for (const item of group.tests) {
      cases.push({
        category: group.category,
        valid: group.valid,
        surface: item.source,
        expected: item.term,
        rule: item.rule,
        reasons: item.reasons ?? [],
      });
    }
  }
  return cases;
}

/**
 * Extracts every deinflection assertion from 10ten's `src/background/deinflect.test.ts`.
 * Evaluates each `it(...)` body's `cases` array or direct `deinflect(...)` call using safe stubs for `Reason` and
 * `WordType`.
 */
export function extractTentenCases(sourceText: string): TentenCase[] {
  const blocks = splitItBlocks(sourceText);
  const cases: TentenCase[] = [];

  for (const { title, body } of blocks) {
    const isNegative = /\bdoes NOT\b/i.test(title);
    const casesDecl = /const\s+cases(?:\s*:[^=]+)?\s*=\s*\[/.exec(body);

    if (casesDecl) {
      const arrayStart = casesDecl.index + casesDecl[0].length - 1;
      const arrayEnd = findMatchingBracket(body, arrayStart, '[', ']');
      const rawArray = evalTentenArray(body.slice(arrayStart, arrayEnd + 1));

      if (isNegative) {
        const expected = matchTargetWord(body);
        const typeMask = matchWordTypeExpression(body);
        for (const item of rawArray) {
          if (typeof item === 'string' && expected) {
            cases.push({ block: title, valid: false, surface: item, expected, wordTypeMask: typeMask });
          }
        }
        continue;
      }

      // Check loop binding order: `[plain, inflected, ...]` vs `[inflected, plain, ...]` vs `[inflected, reasons]`.
      const loopVars = /for\s*\(\s*const\s*\[([^\]]+)\]\s*of\s*cases\s*\)/.exec(body);
      const names = loopVars?.[1]?.split(',').map((s) => s.trim()) ?? [];
      const inflectedIdx = names.indexOf('inflected');
      const plainIdx = names.indexOf('plain');
      const typeIdx = names.indexOf('type');
      const fixedPlain = plainIdx === -1 ? matchTargetWord(body) : null;
      const fixedType = typeIdx === -1 ? matchWordTypeExpression(body) : null;

      for (const row of rawArray) {
        if (!Array.isArray(row)) continue;
        const surface = row[Math.max(inflectedIdx, 0)];
        const expected = plainIdx >= 0 ? row[plainIdx] : fixedPlain;
        const rowType = typeIdx >= 0 && typeof row[typeIdx] === 'number' ? (row[typeIdx] as number) : fixedType;
        if (typeof surface === 'string' && typeof expected === 'string') {
          cases.push({ block: title, valid: true, surface, expected, wordTypeMask: rowType });
        }
      }
      continue;
    }

    // Single-call test: `const result = deinflect('...');`
    const callMatch = /deinflect\(\s*['"]([^'"]+)['"]\s*\)/.exec(body);
    const expected = matchTargetWord(body);
    if (callMatch?.[1] && expected) {
      cases.push({
        block: title,
        valid: !isNegative,
        surface: callMatch[1],
        expected,
        wordTypeMask: matchWordTypeExpression(body),
      });
    }
  }

  return cases;
}

/** Parses J-UniMorph TSV rows (`lemma\tsurface\tfeatures`). */
export function extractJunimorphCases(sourceText: string): JunimorphCase[] {
  const cases: JunimorphCase[] = [];
  for (const rawLine of sourceText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const cols = line.split('\t');
    if (cols.length < 3) continue;
    const [lemma, surface, features] = cols;
    if (lemma && surface && features) {
      cases.push({ lemma, surface, features });
    }
  }
  return cases;
}

function splitItBlocks(sourceText: string): Array<{ title: string; body: string }> {
  const blocks: Array<{ title: string; body: string }> = [];
  const pattern = /\bit\(\s*(['"])((?:\\.|(?!\1).)*)\1\s*,\s*\(\s*\)\s*=>\s*\{/g;
  for (const match of sourceText.matchAll(pattern)) {
    const title = match[2] ?? '';
    const openBrace = (match.index ?? 0) + match[0].length - 1;
    const closeBrace = findMatchingBracket(sourceText, openBrace, '{', '}');
    blocks.push({ title, body: sourceText.slice(openBrace + 1, closeBrace) });
  }
  return blocks;
}

function evalTentenArray(arrayLiteral: string): unknown[] {
  const reasonProxy = new Proxy<Record<string, string>>(
    {},
    {
      get: (_target, prop) => (typeof prop === 'string' ? prop : ''),
    },
  );
  const sandbox = Object.assign(Object.create(null), {
    Reason: reasonProxy,
    WordType: TENTEN_WORD_TYPE,
  });
  return vm.runInNewContext(`(${arrayLiteral})`, sandbox, { timeout: 2_000 }) as unknown[];
}

function matchTargetWord(body: string): string | null {
  const candidateMatch = /candidate\.word\s*===?\s*['"]([^'"]+)['"]/.exec(body);
  if (candidateMatch?.[1]) return candidateMatch[1];
  const propMatch = /\bword:\s*['"]([^'"]+)['"]/.exec(body);
  return propMatch?.[1] ?? null;
}

function matchWordTypeExpression(body: string): number | null {
  // Match `type: WordType.X | WordType.Y`, `type: 2`, `candidate.type & WordType.X`, or `expect(match!.type).toEqual(WordType.X)`.
  const exprMatch =
    /expect\([^)]*\.type\)\.toEqual\(\s*([^)]+)\s*\)/.exec(body) ??
    /candidate\.type\s*&\s*([WordType.\w\s|]+)/.exec(body) ??
    /\btype:\s*([0-9]+|WordType\.[A-Za-z0-9_]+(?:\s*\|\s*WordType\.[A-Za-z0-9_]+)*)/.exec(body);
  if (!exprMatch?.[1]) return null;
  const raw = exprMatch[1].trim();
  const sandbox = Object.assign(Object.create(null), { WordType: TENTEN_WORD_TYPE });
  try {
    const val = vm.runInNewContext(`(${raw})`, sandbox, { timeout: 500 });
    return typeof val === 'number' ? val : null;
  } catch {
    return null;
  }
}

/** Finds the closing delimiter matching `openIdx`, skipping single/double/template strings and JS comments. */
export function findMatchingBracket(source: string, openIdx: number, openChar: string, closeChar: string): number {
  let depth = 0;
  let quote: string | null = null;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = openIdx; i < source.length; i++) {
    const ch = source[i] ?? '';
    const next = source[i + 1] ?? '';

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }

    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
  }

  throw new Error(`Unclosed ${openChar} starting at offset ${openIdx}`);
}
