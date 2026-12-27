import { CARD_TOUCH } from '~/utils/cardFrame';
import type { StudyOptions } from '~/utils/study';

/** The answer has just shown by itself, and a key pressed now was meant for the button that showed it. */
const JUST_MS = 500;
/** What gives the reader the whole time again. A wheel turns many times a second. */
const TOUCHES: readonly string[] = ['pointerdown', 'keydown', 'wheel', 'touchmove', CARD_TOUCH];
const TOUCH_MS = 250;
/** What says that somebody is there. */
const SIGNS = [...TOUCHES, 'pointermove'];

/**
 * The clock of a review. The answer shows by itself, and a card that nobody answers counts as failed, each after the
 * seconds the reader wants. A word they see for the first time waits for them: there is nothing to remember yet.
 */
export function useCardClock(state: {
  /** The card on the table, by another name each time it comes. Null with none. */
  card: () => string | null;
  isNew: () => boolean;
  revealed: () => boolean;
  options: () => Pick<StudyOptions, 'showAfter' | 'failUnshown' | 'failAfter'> | null;
  /** The reader is at something else: a dialog, or what sounds. */
  held: () => boolean;
  reveal: () => void;
  fail: () => void;
  /** It is time to fail one more card, and nothing says that the reader is still there. */
  nobody: () => void;
}) {
  /** The answer showed by itself, and with that the word is failed. */
  const late = ref(false);
  /** Whatever the reader does with the answer in sight gives them the whole time again. */
  const touches = ref(0);
  let touchedAt = 0;
  let isThere = true;
  let shownAt = 0;

  const seconds = () => {
    const { showAfter = 0, failAfter = 0 } = state.options() ?? {};
    if (state.isNew()) return 0;
    return state.revealed() ? failAfter : showAfter;
  };
  const timer = useAnswerTimer({
    seconds,
    front: () => {
      const card = state.card();
      return card !== null && state.revealed() ? `${card}:${touches.value}` : card;
    },
    held: state.held,
    done() {
      if (!state.revealed()) {
        late.value = state.options()?.failUnshown === true;
        shownAt = Date.now();
        state.reveal();
      } else if (isThere) {
        isThere = false;
        state.fail();
      } else state.nobody();
    },
  });
  watch(state.card, () => {
    late.value = false;
  });

  function onSign({ type }: Event) {
    isThere = true;
    if (!state.revealed() || !TOUCHES.includes(type) || Date.now() - touchedAt < TOUCH_MS) return;
    touchedAt = Date.now();
    touches.value += 1;
  }
  onMounted(() => {
    for (const sign of SIGNS) window.addEventListener(sign, onSign, { capture: true, passive: true });
  });
  onBeforeUnmount(() => {
    for (const sign of SIGNS) window.removeEventListener(sign, onSign, { capture: true });
  });

  return {
    late,
    running: timer.running,
    /** The time that runs, to draw it: another name is another time from its start. */
    bar: computed(() => (timer.front.value === null ? null : { id: timer.front.value, seconds: seconds() })),
    justShown: () => Date.now() - shownAt < JUST_MS,
  };
}
