import type { DataSource } from 'typeorm';
import type { SentenceWord } from '@brigadasos/nadeshiko-shared/studyApi';
import { client, INDEX_NAME } from '@config/elasticsearch';
import type { SlimToken } from '@app/models/Segment';
import type { SegmentDocumentShape } from '@app/services/search/SegmentDocument';
import { isCountableToken, tokenAttributionCacheKey } from '@app/services/search/segmentDocument/wordAttribution';
import { attributeTokensOnDemand } from '@app/services/search/segmentDocument/wordAttributionLookup';
import { wordSummaries } from '@app/services/dictionary/vocabulary';
import type { CachedUserVocabulary } from '@app/services/vocabulary/types';
import { studiedWords } from './cards';
import { isStudyWord } from './sources';
import { spokenWord } from './spokenWords';

/** The words of a sentence worth a card, in the order they are said. Null when the sentence is not there. */
export async function sentenceWords(
  db: DataSource,
  userId: number,
  vocabulary: CachedUserVocabulary,
  segmentId: number,
  locale: 'en' | 'es',
): Promise<SentenceWord[] | null> {
  const found = await client.search<SegmentDocumentShape>({
    index: INDEX_NAME,
    size: 1,
    track_total_hits: false,
    _source: ['tokens'],
    query: { bool: { filter: [{ ids: { values: [String(segmentId)] } }, { term: { status: 'ACTIVE' } }] } },
  });
  const hit = found.hits.hits[0];
  if (!hit) return null;
  const tokens: SlimToken[] = hit._source?.tokens ?? [];
  const attributed = await attributeTokensOnDemand(tokens);
  const first = new Map<number, SlimToken>();
  for (const token of tokens) {
    const id = isCountableToken(token) ? attributed.get(tokenAttributionCacheKey(token)) : null;
    if (id && !first.has(spokenWord(id))) first.set(spokenWord(id), token);
  }
  const ids = [...first.keys()];
  const [summaries, studied] = await Promise.all([wordSummaries(db, ids, locale), studiedWords(db, userId, ids)]);
  const byId = new Map(summaries.map((word) => [word.id, word]));
  return [...first].flatMap(([wordId, token]): SentenceWord[] => {
    const word = byId.get(wordId);
    if (!word || !isStudyWord({ pos: word.pos, jlpt: word.jlpt !== null, name: word.name })) return [];
    const card = studied.get(wordId);
    return [
      {
        wordId,
        headword: word.headword,
        reading: word.reading,
        furigana: word.furigana,
        gloss: word.gloss,
        b: token.b,
        e: token.e,
        known: vocabulary.knownSet.has(wordId) || vocabulary.ignoredSet.has(wordId),
        key: card && !card.suspended_at ? card.key : null,
      },
    ];
  });
}
