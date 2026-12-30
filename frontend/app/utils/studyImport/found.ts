import type { ImportFound } from '@brigadasos/nadeshiko-shared/studyImport';

/** Whether what an import brought is told in words, as when each one has a card of ours, or in cards: those that go on
 * looking as they did in Anki may be of no word, or several of the same one. */
export const unitOf = (found: ImportFound | null): 'study.words' | 'study.cards.count' =>
  found?.looks ? 'study.cards.count' : 'study.words';

/** What only a card of ours shows, and is nothing to say of the ones that look as they did in Anki. */
export const isOnlyOurs = (found: ImportFound | null, what: string): boolean =>
  Boolean(found?.looks) && ['scenes', 'notes', 'texts'].includes(what);
