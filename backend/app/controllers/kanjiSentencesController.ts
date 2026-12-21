import type { Request, Response } from 'express';
import { AppDataSource } from '@config/database';
import { AccessDeniedError, InvalidRequestError, NotFoundError } from '@app/errors';
import { isInternalProxyRequest } from '@lib/internalProxy';
import { isSingleCharacter } from '@app/services/dictionary/kanji';
import { servedKanjiSentences } from '@app/services/dictionary/kanjiSentences';

/** A kanji page's example sentences and counts, the same for every visitor: read from what is stored
 * (`kanjiSentences.ts`). Server-only: the frontend server caches it and renders the page. */
export async function kanjiPageSentences(req: Request, res: Response) {
  if (!isInternalProxyRequest(req)) throw new AccessDeniedError('Internal route');
  const character = String(req.params.character ?? '');
  if (!isSingleCharacter(character)) throw new InvalidRequestError('character must be a single kanji');
  const sentences = await servedKanjiSentences(AppDataSource, character);
  if (!sentences) throw new NotFoundError(`No kanji page for ${character}`);
  res.json(sentences);
}
