import { parseStudyCardKey } from '@brigadasos/nadeshiko-shared/study';
import { DECK_NAME_LENGTH } from '@brigadasos/nadeshiko-shared/studyApi';
import {
  dateOf,
  historyOf,
  type ImportedCard,
  type ImportedFile,
  type ImportedReview,
  type ImportedScene,
  type ImportedSettings,
  OWN_FILES,
} from '@brigadasos/nadeshiko-shared/studyImport';
import {
  finish,
  isRecord,
  leave,
  MAX_FILE_NAME,
  MAX_MEANING,
  MAX_NOTE,
  MAX_SENTENCE,
  MAX_WORD,
  numberOf,
  type ReadCards,
  recordsOf,
  textOf,
} from '~/utils/studyImport/cards';

/** Our own backup (`backupFile` in `~/utils/studyFiles`). */

export const isBackup = (file: Record<string, unknown>): boolean => file.type === 'nadeshiko-study';

function stateOf(state: unknown): 'new' | 'learning' | 'review' {
  if (state === 'review') return 'review';
  return state === 'learning' || state === 'relearning' ? 'learning' : 'new';
}

const numbersOf = (value: unknown): number[] | undefined =>
  Array.isArray(value) && value.every((item) => numberOf(item) !== undefined) ? value : undefined;

function settingsOf(raw: unknown): ImportedSettings | null {
  if (!isRecord(raw)) return null;
  const options = isRecord(raw.options) ? raw.options : {};
  return {
    weights: numbersOf(raw.weights),
    retention: numberOf(raw.retention),
    dayStartHour: numberOf(raw.dayStartHour),
    newPerDay: numberOf(raw.newPerDay),
    learningSteps: numbersOf(options.learningSteps),
    relearningSteps: numbersOf(options.relearningSteps),
    // Zero is without a limit.
    longestWait: numberOf(options.longestWait) || undefined,
    weekdayLoad: numbersOf(options.weekdayLoad),
  };
}

function answersOf(card: Record<string, unknown>): ImportedReview[] {
  return recordsOf(card.reviews).flatMap((review): ImportedReview[] => {
    const at = dateOf(numberOf(review.at));
    const rating = numberOf(review.rating);
    if (at === undefined || rating === undefined || ![0, 1, 2, 3, 4].includes(rating)) return [];
    const [ms, interval] = [numberOf(review.ms) ?? 0, numberOf(review.interval) ?? 0];
    const [id, origin] = [textOf(review.id, MAX_WORD), textOf(review.origin, MAX_WORD)];
    if (!id || !origin) return [[at, rating, ms, interval]];
    return [[at, rating, ms, interval, id, textOf(review.segment, MAX_WORD) ?? null, origin]];
  });
}

/** What the card had in the app it came from. Its files are not in the backup, but in that app or in its own file. */
function ownOf(raw: unknown): ImportedScene | undefined {
  if (!isRecord(raw)) return undefined;
  const files = OWN_FILES.flatMap((what): Array<[string, ImportedFile]> => {
    const [name, size] = Array.isArray(raw[what]) ? raw[what] : [];
    const called = textOf(name, MAX_FILE_NAME);
    return called ? [[what, [called, numberOf(size) ?? 0]]] : [];
  });
  if (files.length === 0) return undefined;
  const marked = numbersOf(raw.marked);
  return {
    sentence: textOf(raw.sentence, MAX_SENTENCE),
    ...(marked?.length === 2 ? { marked: marked as [number, number] } : {}),
    translation: textOf(raw.translation, MAX_SENTENCE),
    ...Object.fromEntries(files),
  };
}

export function readBackup(file: Record<string, unknown>): ReadCards {
  const left: ReadCards['left'] = {};
  const cards: ImportedCard[] = [];
  for (const card of recordsOf(file.cards)) {
    const parts = parseStudyCardKey(card.key);
    if (!parts || !isRecord(card.schedule)) {
      leave(left, 'noWord');
      continue;
    }
    const { schedule } = card;
    const state = stateOf(schedule.state);
    const [own, deck] = [ownOf(card.own), textOf(card.deck, DECK_NAME_LENGTH)];
    cards.push({
      word: textOf(card.word, MAX_WORD) ?? parts.reading,
      reading: parts.reading,
      wordId: parts.wordId,
      state,
      ...(card.suspended === true ? { paused: true } : {}),
      ...(state === 'new' ? {} : { dueAt: dateOf(numberOf(schedule.dueAt)) }),
      ...(state === 'review' ? { days: numberOf(schedule.intervalDays) } : {}),
      addedAt: dateOf(numberOf(card.addedAt)),
      reviews: historyOf(answersOf(card)),
      meaning: textOf(card.meaning, MAX_MEANING),
      note: textOf(card.note, MAX_NOTE),
      key: String(card.key),
      addedFrom: textOf(card.addedFrom, MAX_WORD),
      segment: textOf(card.segment, MAX_WORD),
      ...(card.pinned === true ? { pinned: true } : {}),
      ...(own ? { own } : {}),
      ...(deck ? { deck } : {}),
    });
  }
  return finish(cards, left, settingsOf(file.settings));
}
