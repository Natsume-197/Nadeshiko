import { RATING_KNEW, type StudyRating } from '@brigadasos/nadeshiko-shared/study';
import type { StudyKey } from '~/utils/study';
import { isAside } from '~/utils/reviewAside';
import { actionOf, type ChangedKeys, ratingOf } from '~/utils/studyKeys';

type AnswerKey = 'reveal' | 'again' | 'hard' | 'good' | 'easy';

export interface ReviewKeyActions extends Partial<Record<Exclude<StudyKey, AnswerKey>, () => void>> {
  reveal: () => void;
  answer?: (rating: StudyRating) => void;
  undo: () => void;
  exit?: () => void;
}

const EDITABLE = ['INPUT', 'TEXTAREA', 'SELECT'];

const isAnswer = (action: StudyKey): action is AnswerKey =>
  ['reveal', 'again', 'hard', 'good', 'easy'].includes(action);

/**
 * The keyboard of a review: Space shows the answer and then says "Knew it". Numbers follow the buttons on screen, or
 * Anki's own with four of them. On the start page the key that shows an answer begins, as if a card were next.
 */
export function useReviewKeys(
  state: {
    active: () => boolean;
    revealed: () => boolean;
    buttons: () => 2 | 4;
    /** The ones the reader changed. */
    keys?: () => ChangedKeys | undefined;
  },
  actions: ReviewKeyActions,
) {
  const { isAnyModalOpen } = useModalState();
  const { openDropdownId, isTokenTooltipOpen, dismissTokenTooltips } = useDropdownState();

  // What was open when the key went down: a menu closes itself on Escape before this page hears about it.
  let menuOpen = false;
  let wordCardOpen = false;
  // A button keeps the focus after a click, and gets it back when the dialog it opened closes. Whoever is using the
  // pointer wants Space for the card; whoever moved to a button with Tab wants to press it.
  let byPointer = false;
  const onPointerdown = () => {
    byPointer = true;
  };
  function onKeydownFirst(event: KeyboardEvent) {
    menuOpen = isAnyModalOpen.value || openDropdownId.value !== null;
    wordCardOpen = isTokenTooltipOpen.value;
    if (event.key === 'Tab' && !menuOpen) byPointer = false;
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || menuOpen) return;
    const target = event.target as HTMLElement;
    if (target.isContentEditable || EDITABLE.includes(target.tagName) || isAside(target)) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === 'z' && !event.shiftKey) {
      event.preventDefault();
      actions.undo();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (key === 'escape') {
      if (!wordCardOpen) actions.exit?.();
      return;
    }
    if ((key === ' ' || key === 'enter') && !byPointer && target.closest('button, a, [role="button"]')) return;

    const action = actionOf(key, state.keys?.());
    // The last answer can be taken back from the end screen too.
    if (!action || (!state.active() && action !== 'undo')) return;
    if (!isAnswer(action)) {
      const run = actions[action];
      if (!run) return;
      event.preventDefault();
      // Held down, a key would go on with the next card.
      if (!event.repeat) run();
      return;
    }
    const rating = action === 'reveal' ? RATING_KNEW : ratingOf(action, state.buttons());
    if (rating === null) return;
    event.preventDefault();
    if (event.repeat) return;
    if (!state.revealed()) {
      if (action === 'reveal') actions.reveal();
      return;
    }
    dismissTokenTooltips();
    actions.answer?.(rating);
  }

  onMounted(() => {
    // What has the focus as the page opens is the link that led here, and it has done its work.
    byPointer = document.activeElement !== null && document.activeElement !== document.body;
    window.addEventListener('pointerdown', onPointerdown, true);
    window.addEventListener('keydown', onKeydownFirst, true);
    window.addEventListener('keydown', onKeydown);
  });
  onBeforeUnmount(() => {
    window.removeEventListener('pointerdown', onPointerdown, true);
    window.removeEventListener('keydown', onKeydownFirst, true);
    window.removeEventListener('keydown', onKeydown);
  });
}
