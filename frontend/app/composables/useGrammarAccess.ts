/**
 * What the backend said about the last search's grammar filter (`X-Grammar-Access`): `patron` and `trial` searched
 * it whole; `limited-patreon` (today's free searches already used) and `limited-sign-in` (no account) dropped the
 * grammar filter. Absent when no grammar filter was requested or when a public home-page demo was searched.
 */
export type GrammarAccessOutcome = 'patron' | 'trial' | 'limited-patreon' | 'limited-sign-in';

const OUTCOMES: readonly GrammarAccessOutcome[] = ['patron', 'trial', 'limited-patreon', 'limited-sign-in'];

export const readGrammarAccessOutcome = (value: string | null | undefined): GrammarAccessOutcome | null =>
  OUTCOMES.find((outcome) => outcome === value) ?? null;

/** How the grammar list treats a pick that would require grammar access, before anything is searched. */
export type GrammarComboGate = 'trial-available' | 'locked-sign-in' | 'locked-patreon';

/** A grammar filter's identity, as the backend keys today's trial: the same points in any order. */
export const grammarComboKey = (grammar: readonly string[], grammarExclude: readonly string[]): string =>
  `${[...grammar].sort().join(',')}|${[...grammarExclude].sort().join(',')}`;

/** Key for a search's grammar filter when any point is required or excluded, or null when no grammar filter is set. */
export const activeGrammarComboKey = (
  grammar: readonly string[] | undefined,
  grammarExclude: readonly string[] | undefined,
): string | null =>
  (grammar?.length ?? 0) > 0 || (grammarExclude?.length ?? 0) > 0
    ? grammarComboKey(grammar ?? [], grammarExclude ?? [])
    : null;

/** Free distinct grammar searches a signed-in account gets per UTC day (mirrors backend `DAILY_FREE_GRAMMAR_COMBOS`). */
export const DAILY_FREE_GRAMMAR_COMBOS = 5;

/**
 * Grammar search is for patrons, with five free distinct grammar searches a day for a signed-in
 * account. The backend decides; this keeps what it has said so the bar can mark it before the reader searches:
 * - the last search's outcome, for its chips and the notice above the results;
 * - for this session, whether the reader has been seen to be a patron, and which filters today's free
 *   allowance went to, so another one is shown locked once all five are spent.
 * Nothing here grants anything: an unknown reader is shown the trial as available, and the backend has the last word.
 */
export function useGrammarAccess() {
  const user = userStore();
  const outcome = useState<GrammarAccessOutcome | null>('grammar-access-outcome', () => null);
  /** What the last outcome was about, so a later search with another combination is not judged by it. */
  const outcomeCombo = useState<string | null>('grammar-access-combo', () => null);
  const seenPatron = useState<boolean>('grammar-access-patron', () => false);
  /** Today's trial: the UTC day, the distinct combinations claimed so far, and whether the backend already said spent. */
  const trial = useState<{ day: string; combos: string[]; exhausted: boolean } | null>(
    'grammar-access-trial',
    () => null,
  );

  const today = () => new Date().toISOString().slice(0, 10);

  /** Record what a search's response said, for the combination it asked for. */
  function record(next: GrammarAccessOutcome | null, combo: string | null) {
    outcome.value = next;
    outcomeCombo.value = next ? combo : null;
    if (next === 'patron') seenPatron.value = true;
    if (next === 'trial' && combo) {
      const day = today();
      const prev = trial.value?.day === day ? trial.value : { day, combos: [], exhausted: false };
      const combos = prev.combos.includes(combo) ? prev.combos : [...prev.combos, combo];
      trial.value = { day, combos, exhausted: prev.exhausted };
    }
    if (next === 'limited-patreon') {
      const day = today();
      const prev = trial.value?.day === day ? trial.value : { day, combos: [], exhausted: false };
      trial.value = { day, combos: prev.combos, exhausted: true };
    }
  }

  /** How the grammar list should treat picking a point that makes `combo` a combination. */
  function gateFor(combo: string): GrammarComboGate | null {
    if (seenPatron.value || user.isAdmin) return null;
    if (!user.isLoggedIn) return 'locked-sign-in';
    const current = trial.value?.day === today() ? trial.value : null;
    if (current?.combos.includes(combo)) return 'trial-available';
    if (current?.exhausted || (current?.combos.length ?? 0) >= DAILY_FREE_GRAMMAR_COMBOS) return 'locked-patreon';
    return 'trial-available';
  }

  /** The outcome that applies to the combination now in the URL, if the last search was about it. */
  const outcomeFor = (combo: string | null): GrammarAccessOutcome | null =>
    combo !== null && combo === outcomeCombo.value ? outcome.value : null;

  return { outcome, record, gateFor, outcomeFor };
}
