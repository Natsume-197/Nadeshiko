import type { SearchResult } from '~/types/search';

export { GRAMMAR_LEVEL_PARAM, grammarName } from '#shared/utils/grammarName';

/*
 * Grammar lessons (task 57): what the frontend server's `/api/grammar` routes return, and how a lesson's sentences
 * become the search's own `SearchResult`, so the search components draw them.
 */

export type GrammarLevel = 'N5' | 'N4' | 'N3' | 'N2' | 'N1';
export type SearchableGrammarLevel = GrammarLevel | 'NON_JLPT';

export interface GrammarIndexPoint {
  slug: string;
  /** The lesson's name in its address (`です`), see `grammarName`. */
  name: string;
  pattern: string;
  meaning: string;
  order: number;
  sentences: number;
  search?: boolean;
  searchSlug?: string;
}

export interface SearchableGrammarPoint {
  slug: string;
  searchSlug: string;
  name: string;
  pattern: string;
  meaning: string;
  level: SearchableGrammarLevel;
  sentences: number;
}

export interface GrammarIndex {
  level: GrammarLevel;
  levels: Array<{ level: GrammarLevel; points: number }>;
  units: Array<{ number: number; title: string; points: GrammarIndexPoint[] }>;
}

export interface GrammarLinkedPoint {
  slug: string;
  /** Null when the point has no lesson yet. */
  name: string | null;
  pattern: string;
  meaning: string;
  level: GrammarLevel;
  difference: string;
}

export interface GrammarStructureRow {
  attachesTo: string;
  form: Array<{ t: string; g?: 'link' | 'core' }>;
}

export interface GrammarLessonText {
  meaning: string;
  summary: string;
  details: { category: string; attachesTo: string; register: string };
  structure: { standard: GrammarStructureRow[]; formal: GrammarStructureRow[] };
  usage: Array<{ heading: string; paragraphs: string[]; examples: string[] }>;
  synonyms: GrammarLinkedPoint[];
  related: GrammarLinkedPoint[];
}

export interface GrammarSentence {
  segment: SearchResult['segment'] & { mediaPublicId: string };
  b: number;
  e: number;
}

export interface GrammarLesson {
  slug: string;
  name: string;
  level: GrammarLevel;
  unit: { number: number; title: string; size: number };
  order: number;
  pattern: string;
  search: boolean;
  searchSlug: string;
  sentenceCount: number;
  text: GrammarLessonText;
  previous: { slug: string; name: string; pattern: string } | null;
  next: { slug: string; name: string; pattern: string } | null;
  existing: string[];
  examples: Array<GrammarSentence & { slot: string }>;
  scenes: GrammarSentence[];
  media: Record<string, SearchResult['media']>;
}

export const GRAMMAR_LEVELS: GrammarLevel[] = ['N5', 'N4', 'N3', 'N2', 'N1'];

/** A grammar lesson's page (`/grammar/です`), from its name. */
export function buildGrammarPath(name: string): string {
  return `/grammar/${encodeURIComponent(name)}`;
}

/** A level's lessons: N5 is the bare `/grammar`, so it has one address. */
export function buildGrammarLevelPath(level: GrammarLevel): string {
  return level === 'N5' ? '/grammar' : `/grammar/${level.toLowerCase()}`;
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The span the rule matched as the search highlight (`<em>`), which the sentence renderer already reads. */
export function grammarHighlight(content: string, b: number, e: number): string {
  return `${escapeHtml(content.slice(0, b))}<em>${escapeHtml(content.slice(b, e))}</em>${escapeHtml(content.slice(e))}`;
}

/** A lesson sentence as a search result: its title from the lesson's media, the grammar highlighted. */
export function sentenceResult(sentence: GrammarSentence, media: GrammarLesson['media']): SearchResult {
  const { segment } = sentence;
  return {
    segment: {
      ...segment,
      textJa: { ...segment.textJa, highlight: grammarHighlight(segment.textJa.content, sentence.b, sentence.e) },
    },
    media: media[segment.mediaPublicId] as SearchResult['media'],
    blobAudio: null,
    blobAudioUrl: null,
    expandedWindow: null,
  };
}
