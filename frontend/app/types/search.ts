export type {
  SearchFilters,
  MediaFilterItem,
  Segment,
  CategoryCount,
  Media,
  SearchResponse as SdkSearchResponse,
  SearchStatsResponse as SdkSearchStatsResponse,
  SearchMultipleResponse as SdkSearchMultipleResponse,
  SegmentContextResponse as SdkSegmentContextResponse,
} from '@brigadasos/nadeshiko-sdk';

import type {
  Category,
  Media,
  Segment,
  MediaSearchStats,
  SearchPagination,
  WordMatchMedia,
} from '@brigadasos/nadeshiko-sdk';
import type { ListedCard } from '~/utils/studyCards';
import type { SlimToken } from '~/utils/tokenEnrichment';

export interface SegmentComprehension {
  unknownCount: number;
  unknownWords?: string[];
  unknownTokenIndices?: number[];
  unknownTokens?: Array<{ idx: number; wordId: number; word: string }>;
}

export type AnnotatedSegment = Segment & {
  comprehension?: SegmentComprehension | null;
  textJa: Segment['textJa'] & { tokens?: SlimToken[] };
};

/** A span of playback, in milliseconds from the start of the episode or video. */
export type ClipWindow = { startMs: number; endMs: number };

/** A word of the reader as a list shows it. */
export type StudiedWord = Pick<ListedCard, 'key' | 'headword' | 'reading' | 'furigana' | 'meaning'>;

/** A search result with includes resolved (segment joined with its media). */
export type SearchResult = {
  media: Media;
  segment: AnnotatedSegment;
  /** Provenance of this result, independent of later filter changes and unrelated episode exports. */
  smartSearchOrigin?: { level: 0 | 1 | 2 | 3; mode: 'exact' | 'at_most' };
  /** Client-side audio concatenation blob, set by useSegmentConcatenation. */
  blobAudio: Blob | null;
  blobAudioUrl: string | null;
  /**
   * Expanded playback span, null for the original line. Keep it separate from segment timestamps so expansion
   * does not move card timestamps, YouTube links or Anki timestamps; see `resolveClipWindow`.
   */
  expandedWindow: ClipWindow | null;
  /** The word that a list to listen to (`/study/listen`) plays it for. */
  studiedWord?: StudiedWord;
};

/** Search response with includes resolved into flat SearchResult array. */
export type SearchResponse = {
  results: SearchResult[];
  pagination?: SearchPagination;
};

/** MediaSearchStats enriched with media metadata from includes. */
export type ResolvedMediaStats = MediaSearchStats &
  Pick<Media, 'nameRomaji' | 'nameEn' | 'nameJa' | 'category' | 'airingFormat' | 'slug'>;

export type ResolvedCategoryCount = {
  category: Category;
  count: number;
  /** Count with the hidden-media exclusion lifted; equals `count` when no exclusion is in effect. */
  realCount: number;
};

export type SearchStatsResponse = {
  media: ResolvedMediaStats[];
  categories: ResolvedCategoryCount[];
};

/** Structural sidebar view of merged results and stats, independent of container assembly. */
export type SearchSidebarData = {
  results?: SearchResult[];
  media?: ResolvedMediaStats[];
  categories?: ResolvedCategoryCount[];
};

export type SegmentContextResponse = {
  segments: SearchResult[];
};

export type MultiSearchResult = {
  word: string;
  isMatch: boolean;
  matchCount: number;
  media?: Array<WordMatchMedia>;
};

export type MultiSearchResponse = {
  results: MultiSearchResult[];
};
