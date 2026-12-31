/** What our model changed in the words of a title (`/v1/admin/said-words`), as the server and the page of an admin tell it. */

export interface SaidWordOption {
  wordId: number;
  headword: string;
  reading: string | null;
  gloss: string;
}

export interface SaidWordChange {
  /** As it is written in the sentences. */
  surface: string;
  /** The word that its spelling gave. */
  before: SaidWordOption | null;
  /** Null for a name, or when no word is said there. */
  now: SaidWordOption | null;
  isName: boolean;
  /** An admin chose it: no model changes it again. */
  byHand: boolean;
  /** The model was not so certain in some of them. */
  isDoubtful: boolean;
  sentences: Array<{ segmentId: number; publicId: string; start: number; ja: string; translation: string | null }>;
}

/** The most places that one request changes. */
export const MAX_SAID_PLACES = 2_000;

export interface ModelImpact {
  mediaId: number;
  previous: string[];
  manual: number;
  changes: Array<{
    segmentId: number;
    start: number;
    surface: string;
    before: number | null;
    after: number | null;
    reviewed: number;
    saved: number;
    personal: number;
    cards: Array<{ id: string; reading: string; kind: number; reviewed: boolean; personal: boolean }>;
  }>;
}
export interface ModelReport extends ModelImpact {
  id: number;
  version: string;
  status: 'preview' | 'indexing' | 'active';
  labels: Record<number, string>;
}

export interface ModelTitle {
  coverUrl?: string;
  publicId: string;
  title: string;
  japanese: string;
  version: string | null;
  pending: string | null;
  indexing: boolean;
  corrections: number;
  review: number;
}
