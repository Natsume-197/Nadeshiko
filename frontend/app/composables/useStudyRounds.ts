import { useIntervalFn } from '@vueuse/core';
import type { ReviewCard, SessionRounds } from '~/composables/useReviewSession';
import { handleApiError } from '~/utils/apiError';
import { reportError } from '~/utils/reportError';
import { forgetRounds, tellRounds } from '~/utils/roundNotices';
import { opensAt, type RoundsAsked, roundsApi, type StudyRoundsState, viewRounds } from '~/utils/studyRounds';

/** How often the hour is looked at. */
const TICK_MS = 5_000;

/** The rounds that the reader put their day in, if they did: how they go now, and what is done with them. */
export function useStudyRounds() {
  const account = userStore();
  const readerId = () => Number(account.userId);
  const state = shallowRef<StudyRoundsState | null>(null);
  const busy = ref(false);
  /** The server's clock: a device set to another hour must not move them. */
  let clock = 0;
  const now = ref(Date.now());
  const tick = () => {
    now.value = Date.now() + clock;
  };
  useIntervalFn(tick, TICK_MS);

  /** Null without any today. */
  const view = computed(() => {
    const rounds = state.value?.rounds;
    return state.value && rounds ? viewRounds({ ...state.value, rounds }, now.value) : null;
  });

  function take(fresh: StudyRoundsState): void {
    state.value = fresh;
    clock = fresh.now - Date.now();
    tick();
    if (!fresh.rounds) return void forgetRounds();
    tellRounds(
      readerId(),
      opensAt(fresh.rounds, fresh.now).map((at) => at - clock),
    );
  }

  let turn = 0;
  /** Without an answer the day goes on as if it had no rounds, or with what was known of them. */
  async function load(isWanted = () => true): Promise<void> {
    const mine = ++turn;
    try {
      const fresh = await roundsApi.state();
      if (mine === turn && isWanted()) take(fresh);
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
        state.value = null;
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
      state.value = {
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

  /** What the server knows by now, for a session that goes on after a rest with all its answers saved. */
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
