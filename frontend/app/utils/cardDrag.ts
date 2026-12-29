import { RATING_FAILED, RATING_KNEW, type StudyRating } from '@brigadasos/nadeshiko-shared/study';
import type { DragAnswer } from '@brigadasos/nadeshiko-shared/studyApi';
import type { StudyOptions } from '~/utils/study';

/** Dragging the card on the table to answer it: with what, and what each side says. */
export type DragSide = 'left' | 'right';

/** What a side answers, as its button would. */
export interface SideAnswer {
  rating: StudyRating;
  /** The end of the key of its name, in `study.review`. */
  name: 'failed' | 'knew' | 'again' | 'hard' | 'good' | 'easy';
  tone: 'bad' | 'plain' | 'good';
}
export interface CardDrag {
  touch: boolean;
  mouse: boolean;
  left: SideAnswer | null;
  right: SideAnswer | null;
}

const FOUR: Record<Exclude<DragAnswer, 'none'>, SideAnswer> = {
  again: { rating: 1, name: 'again', tone: 'bad' },
  hard: { rating: 2, name: 'hard', tone: 'plain' },
  good: { rating: 3, name: 'good', tone: 'good' },
  easy: { rating: 4, name: 'easy', tone: 'plain' },
};
const FAILED: SideAnswer = { rating: RATING_FAILED, name: 'failed', tone: 'bad' };
const KNEW: SideAnswer = { rating: RATING_KNEW, name: 'knew', tone: 'good' };

/** What can be chosen for a side with these buttons. */
export const dragChoices = (buttons: 2 | 4): readonly DragAnswer[] =>
  buttons === 4 ? ['again', 'hard', 'good', 'easy', 'none'] : ['again', 'good', 'none'];
/** The one of those that something chosen with other buttons is now. */
export const dragChoice = (chosen: DragAnswer, buttons: 2 | 4): DragAnswer =>
  dragChoices(buttons).includes(chosen) ? chosen : 'good';

export function sideAnswer(chosen: DragAnswer, buttons: 2 | 4): SideAnswer | null {
  if (chosen === 'none') return null;
  if (buttons === 4) return FOUR[chosen];
  return chosen === 'again' ? FAILED : KNEW;
}

/** Options kept on the device from before there was a choice say nothing of it. */
export function dragOf(
  options: Pick<StudyOptions, 'buttons'> &
    Partial<Pick<StudyOptions, 'swipe' | 'swipeMouse' | 'swipeLeft' | 'swipeRight'>>,
): CardDrag {
  const { buttons, swipe = true, swipeMouse = false, swipeLeft = 'again', swipeRight = 'good' } = options;
  const left = sideAnswer(swipeLeft, buttons);
  const right = sideAnswer(swipeRight, buttons);
  const answers = left !== null || right !== null;
  return { touch: swipe && answers, mouse: swipeMouse && answers, left, right };
}
