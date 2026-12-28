import { STUDY_TEXT_LIMITS } from '@brigadasos/nadeshiko-shared/study';
import { STUDY_API } from '~/utils/study';

/** What there is to learn in a text. */
export interface TextFound {
  words: number;
  left: number;
}

/** The server reads two texts at a time, and one of somebody else's can be in the way. */
const PATIENT = { retry: 5, retryDelay: 2_000, retryStatusCodes: [408, 429, 500, 502, 503, 504], timeout: 60_000 };

export const textApi = {
  start: (name: string, reader: number) =>
    $fetch<{ id: number }>(`${STUDY_API}/texts`, { method: 'POST', body: { name, reader } }),
  /** A stretch sent twice is stored once, so it can be tried again. */
  add: (id: number, from: number, sentences: string[], reader: number, signal: AbortSignal) =>
    $fetch<{ sentences: number }>(`${STUDY_API}/texts/${id}`, {
      ...PATIENT,
      method: 'POST',
      body: { from, sentences, reader },
      signal,
    }),
  look: (id: number, signal: AbortSignal) => $fetch<TextFound>(`${STUDY_API}/texts/${id}`, { ...PATIENT, signal }),
};

/** The next sentences of a text that fit in one request. */
export function stretchOf(sentences: readonly string[], from: number): string[] {
  const out: string[] = [];
  let characters = 0;
  for (let i = from; i < sentences.length && out.length < STUDY_TEXT_LIMITS.sentences; i++) {
    const sentence = sentences[i] ?? '';
    characters += sentence.length;
    if (characters > STUDY_TEXT_LIMITS.characters) break;
    out.push(sentence);
  }
  return out;
}
