import type { ModelReport, SaidWordChange } from '@brigadasos/nadeshiko-shared/saidWords';

export type { SaidWordChange } from '@brigadasos/nadeshiko-shared/saidWords';

const API = '/v1/admin/said-words';
interface Changes {
  release?: ModelReport | null;
  changes: SaidWordChange[];
}

/** What our model changed in the words of a title. Only for admins. */
export const saidWordsApi = {
  list: (media: string, locale: 'en' | 'es') => $fetch<Changes>(API, { query: { media, locale } }),
  /** Another word in all the sentences of a change, or the one from before. Answers with how the title is left. */
  choose: (media: string, { sentences }: SaidWordChange, to: 'before' | number, locale: 'en' | 'es') =>
    $fetch<Changes>(API, {
      method: 'POST',
      body: { media, to, locale, places: sentences.map(({ segmentId, start }) => ({ segmentId, start })) },
    }),
};
