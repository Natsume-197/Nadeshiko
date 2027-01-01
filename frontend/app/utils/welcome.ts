import type { StartLevel } from '@brigadasos/nadeshiko-shared/startLevels';
import type { WelcomeWord } from '@brigadasos/nadeshiko-shared/welcomeApi';
import { estimateKnown, WORD_TEST_LENGTH } from '@brigadasos/nadeshiko-shared/wordTest';

/** Off until it is finished: a new account goes on to where it was going. Its page is still there in development, at
 * `/welcome`, to work on it. */
export const WELCOME_IS_OPEN = false;

/** Where they may be studying already, by the names that are the same in every language. */
export const WORD_APPS = { anki: 'Anki', wanikani: 'WaniKani', jpdb: 'jpdb', jiten: 'Jiten' } as const;
export type WordApp = keyof typeof WORD_APPS;
export const appIcon = (app: WordApp) => `/icons/apps/${app}.webp`;

export interface Question {
  item: WelcomeWord;
  madeUp: boolean;
}
export type Answer = Question & { known: boolean };

/** A number as each language writes it, always with its separator: Spanish leaves it out of 2515 otherwise. */
export const inFigures = (number: number, locale: string) => number.toLocaleString(locale, { useGrouping: true });

/** An estimate is not exact, and does not look it. */
export const roughly = (words: number) => (words < 50 ? words : Math.round(words / 50) * 50);

/** Reads what this browser kept. Without a store, or with something else in it, there is nothing. */
export function kept<T>(store: () => Storage, key: string): T | undefined {
  try {
    return JSON.parse(store().getItem(key) ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
}

export function keep(store: () => Storage, key: string, value: unknown): void {
  try {
    if (value === undefined) store().removeItem(key);
    else store().setItem(key, JSON.stringify(value));
  } catch {
    // A blocked or full store only loses the place.
  }
}

const offsets = [-0.1, 0.3, -0.4, 0.15, 0, 0.45, -0.25, -0.3, -0.5, 0.35];

/** Probe either side of the current estimate. Avoid recent shows and never reuse a word. */
export function nextQuestion(pool: WelcomeWord[], level: StartLevel, answers: Answer[]): Question | undefined {
  const n = answers.length;
  if (n >= WORD_TEST_LENGTH) return;
  const { rank } = estimateKnown(
    level,
    answers.map(({ item, known, madeUp }) => ({ rank: item.rank, known, madeUp })),
  );
  const target = Math.log(rank) + (offsets[n % offsets.length] ?? 0);
  const recent = answers.slice(-2).map((a) => a.item.scene.show);
  const cost = (word: WelcomeWord) =>
    Math.abs(Math.log(word.rank) - target) + (recent.includes(word.scene.show) ? 0.4 : 0);
  const remaining = pool.filter((word) => !answers.some((a) => a.item.id === word.id));
  const traps = [4, 11, 17].includes(n) ? remaining.filter((word) => word.madeUp) : [];
  const madeUp = traps.length > 0;
  const item = (madeUp ? traps : remaining).sort((a, b) => cost(a) - cost(b))[0];
  return item && { item, madeUp };
}
