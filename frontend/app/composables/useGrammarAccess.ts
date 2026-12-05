/**
 * What the backend said about the last search's grammar combination (`X-Grammar-Access`): `patron` and `trial` searched
 * it whole; `limited-patreon` (today's free combination already used) and `limited-sign-in` (no account) searched only
 * its first required point. Absent when the search asked for one point or none.
 */
export type GrammarAccessOutcome = 'patron' | 'trial' | 'limited-patreon' | 'limited-sign-in';

const OUTCOMES: readonly GrammarAccessOutcome[] = ['patron', 'trial', 'limited-patreon', 'limited-sign-in'];

export const readGrammarAccessOutcome = (value: string | null | undefined): GrammarAccessOutcome | null =>
  OUTCOMES.find((outcome) => outcome === value) ?? null;

/** How the grammar list treats a pick that would make a combination, before anything is searched. */
export type GrammarComboGate = 'trial-available' | 'locked-sign-in' | 'locked-patreon';

/** A combination's identity, as the backend keys today's trial: the same points in any order. */
export const grammarComboKey = (grammar: readonly string[], grammarExclude: readonly string[]): string =>
  `${[...grammar].sort().join(',')}|${[...grammarExclude].sort().join(',')}`;

/**
 * Combining grammar points, or ruling one out, is for patrons, with one free combination a day for a signed-in
 * account. The backend decides; this keeps what it has said so the bar can mark it before the reader searches:
 * - the last search's outcome, for its chips and the notice above the results;
 * - for this session, whether the reader has been seen to be a patron, and which combination (if any) today's trial
 *   went to, so a different one is shown locked rather than searched and narrowed.
 * Nothing here grants anything: an unknown reader is shown the trial as available, and the backend has the last word.
 */
export function useGrammarAccess() {
  const user = userStore();
  const outcome = useState<GrammarAccessOutcome | null>('grammar-access-outcome', () => null);
  /** What the last outcome was about, so a later search with another combination is not judged by it. */
  const outcomeCombo = useState<string | null>('grammar-access-combo', () => null);
  const seenPatron = useState<boolean>('grammar-access-patron', () => false);
  /** Today's trial: the UTC day and the combination it went to, or `*` once it is known to be spent elsewhere. */
  const trial = useState<{ day: string; combo: string } | null>('grammar-access-trial', () => null);

  const today = () => new Date().toISOString().slice(0, 10);

  /** Record what a search's response said, for the combination it asked for. */
  function record(next: GrammarAccessOutcome | null, combo: string | null) {
    outcome.value = next;
    outcomeCombo.value = next ? combo : null;
    if (next === 'patron') seenPatron.value = true;
    if (next === 'trial' && combo) trial.value = { day: today(), combo };
    if (next === 'limited-patreon' && trial.value?.day !== today()) trial.value = { day: today(), combo: '*' };
  }

  /** How the grammar list should treat picking a point that makes `combo` a combination. */
  function gateFor(combo: string): GrammarComboGate | null {
    if (seenPatron.value) return null;
    if (!user.isLoggedIn) return 'locked-sign-in';
    const spent = trial.value?.day === today() ? trial.value.combo : null;
    if (spent && spent !== combo) return 'locked-patreon';
    return 'trial-available';
  }

  /** The outcome that applies to the combination now in the URL, if the last search was about it. */
  const outcomeFor = (combo: string | null): GrammarAccessOutcome | null =>
    combo !== null && combo === outcomeCombo.value ? outcome.value : null;

  return { outcome, record, gateFor, outcomeFor };
}
