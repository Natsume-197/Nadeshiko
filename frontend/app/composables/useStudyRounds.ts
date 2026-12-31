import { useIntervalFn } from '@vueuse/core';
import type { ReviewCard, SessionRounds } from '~/composables/useReviewSession';
import { handleApiError } from '~/utils/apiError';
import { reportError } from '~/utils/reportError';
import { forgetRounds, tellRounds } from '~/utils/roundNotices';
import { readingsOfPage } from '~/utils/studyChanges';
import { sendWhatWaits } from '~/utils/studyQueue';
import { opensAt, type RoundsAsked, roundsApi, type StudyRoundsState, viewRounds } from '~/utils/studyRounds';

/** How often the hour is looked at. */
const TICK_MS = 5_000;

/** The rounds as this page has them, the same for a review and the start page. With whose they are, and how far the server's
 * clock is: a device set to another hour must not move them. */
export const useKnownRounds = () =>
  useState<(StudyRoundsState & { reader: number; clock: number }) | null>('nd-study-rounds', () => null);

/** The rounds that the reader put their day in, if they did: how they go now, and what is done with them. */
export function useStudyRounds() {
  const account = userStore();
  const readerId = () => Number(account.userId);
  const shared = useKnownRounds();
  const state = computed(() => (shared.value?.reader === readerId() ? shared.value : null));
  const busy = ref(false);
  const at = ref(Date.now());
  const now = computed(() => at.value + (state.value?.clock ?? 0));
  const tick = () => {
    at.value = Date.now();
  };
  useIntervalFn(tick, TICK_MS);

  /** Null without any today. */
  const view = computed(() => {
    const rounds = state.value?.rounds;
    return state.value && rounds ? viewRounds({ ...state.value, rounds }, now.value) : null;
  });

  function take(fresh: StudyRoundsState): void {
    const clock = fresh.now - Date.now();
    shared.value = { ...fresh, reader: readerId(), clock };
    tick();
    if (!fresh.rounds) return void forgetRounds();
    tellRounds(
      readerId(),
      opensAt(fresh.rounds, fresh.now).map((at) => at - clock),
    );
  }

  let turn = 0;
  const reading = readingsOfPage();
  /** Without an answer the day goes on as if it had no rounds, or with what was known of them. */
  async function load(isWanted = () => true): Promise<void> {
    const mine = ++turn;
    try {
      await sendWhatWaits(readerId());
      const isLate = reading();
      const fresh = await roundsApi.state();
      if (mine === turn && isWanted() && !isLate()) take(fresh);
    } catch (error) {
      reportError('study:rounds-failed', error);
    }
  }

  /** False when it could not be done, and the reader has been told. */
  async function change(action: () => Promise<StudyRoundsState | null>): Promise<boolean> {
    turn += 1;
    busy.value = true;
    try {
      const fresh = await action();
      if (fresh) take(fresh);
      else {
        shared.value = null;
        forgetRounds();
      }
      return true;
    } catch (error) {
      handleApiError('study:rounds-change-failed', error);
      return false;
    } finally {
      busy.value = false;
    }
  }

  /** The cards of a session that count, with when they were answered. */
  const counted = new Map<string, number>();
  let isRoundDone = false;
  /** A card counts with its first answer, not when it comes back in its learning minutes. */
  const isFirst = ({ schedule }: ReviewCard) => schedule.state === 'new' || schedule.state === 'review';
  const session: SessionRounds = {
    answered(card, at, by) {
      isRoundDone = false;
      if (!state.value?.rounds || !isFirst(card) || counted.has(card.key) === by > 0) return;
      const { times, left } = state.value;
      const taken = times.lastIndexOf(counted.get(card.key) ?? 0);
      if (by > 0) counted.set(card.key, at);
      else counted.delete(card.key);
      tick();
      const before = view.value?.status;
      shared.value = {
        ...state.value,
        times: by > 0 ? [...times, at] : times.filter((_, i) => i !== taken),
        left: left - by,
      };
      isRoundDone = by > 0 && before === 'open' && view.value?.status !== 'open';
    },
    isRoundDone: () => isRoundDone,
    goOn() {
      isRoundDone = false;
    },
  };

  /** What the server knows by now, for a session that begins, or that goes on after a rest with all its answers saved. */
  async function refresh(): Promise<void> {
    counted.clear();
    // One that comes after another answer does not have it.
    await load(() => counted.size === 0);
  }

  return {
    state,
    view,
    busy,
    load,
    session,
    refresh,
    start: (asked: RoundsAsked) => change(() => roundsApi.start(asked, readerId())),
    extend: (minutes: number) => change(() => roundsApi.extend(minutes, readerId())),
    end: () => change(() => roundsApi.end(readerId()).then(() => null)),
  };
}
