import type {
  ModelProgress,
  ModelTitles,
  SaidWordChange,
  SaidWordChoice,
  SaidWordOption,
  SaidWordsOfTitle,
  SaidWordVersion,
  VersionDifference,
} from '@brigadasos/nadeshiko-shared/saidWords';

export type {
  ModelProblem,
  ModelProgress,
  ModelRun,
  ModelTitle,
  ModelTitles,
  ModelVersion,
  SaidWordChange,
  SaidWordChoice,
  SaidWordOption,
  SaidWordsOfTitle,
  SaidWordVersion,
  VersionDifference,
} from '@brigadasos/nadeshiko-shared/saidWords';

const API = '/v1/admin/said-words';

/** One after the other, so that no answer is older than what was chosen before it. */
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(ask: () => Promise<T>): Promise<T> {
  const turn = last.then(ask);
  last = turn.catch(() => undefined);
  return turn;
}

/** What our model changed and doubts in the words of each title. Only for admins. */
export const saidWordsApi = {
  list: (media: string, locale: 'en' | 'es') =>
    inTurn(() => $fetch<SaidWordsOfTitle>(API, { query: { media, locale } })),
  /** The word of all the sentences of a change or of a doubt. Answers with how the title is left. */
  choose: (media: string, { sentences }: Pick<SaidWordChange, 'sentences'>, to: SaidWordChoice, locale: 'en' | 'es') =>
    inTurn(() =>
      $fetch<SaidWordsOfTitle>(API, {
        method: 'POST',
        body: { media, to, locale, places: sentences.map(({ segmentId, start }) => ({ segmentId, start })) },
      }),
    ),
  titles: () => inTurn(() => $fetch<ModelTitles>(`${API}/titles`)),
  /** How the reading goes: only of the titles that move. */
  progress: () => inTurn(() => $fetch<ModelProgress>(`${API}/titles/progress`)),
  run: (media: readonly string[]) =>
    inTurn(() => $fetch<ModelTitles>(`${API}/titles/run`, { method: 'POST', body: { media } })),
  stop: () => inTurn(() => $fetch<ModelTitles>(`${API}/titles/stop`, { method: 'POST' })),
};

export const saidWordId = ({ surface, before, now, isName, byHand }: SaidWordChange) =>
  [surface, before?.wordId, now?.wordId, isName, byHand].join(':');

export const differenceId = ({ surface, before, says }: VersionDifference) =>
  [surface, before?.wordId, ...says.map(({ word, isName }) => word?.wordId ?? isName)].join(':');

/** "V1". */
export const nameOfVersion = (version: SaidWordVersion) => version.toUpperCase();

/** Whether what is searched is in how it is written, or in any of the words or its meaning. */
const has = (q: string, surface: string, words: ReadonlyArray<SaidWordOption | null>) =>
  [surface, ...words.flatMap((word) => [word?.headword, word?.reading, word?.gloss.toLowerCase()])].some((text) =>
    text?.includes(q.toLowerCase()),
  );
export const findSaidWords = (changes: readonly SaidWordChange[], q: string) =>
  changes.filter(({ surface, before, now }) => has(q, surface, [before, now]));
export const findDifferences = (differences: readonly VersionDifference[], q: string) =>
  differences.filter(({ surface, says }) =>
    has(
      q,
      surface,
      says.map(({ word }) => word),
    ),
  );

/** What the window that looks for another word needs. Without how its end was drawn out or cut short, that no word of the
 * dictionary has: すみませんー. */
export const saidWordCard = (change: Pick<SaidWordChange, 'surface'> | null) => ({
  key: '',
  word: { headword: change?.surface.replace(/(?<=.)[ー～っッ]+$/, '') ?? '' },
});
