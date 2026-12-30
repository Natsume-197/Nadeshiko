/** What marks a window that stays beside the card without stopping the review. */
export const REVIEW_ASIDE = 'data-review-aside';

/** Whether this is in one: the keys pressed there are for it, and the card does not take the focus from it. */
export const isAside = (element: Element | null): boolean => element?.closest(`[${REVIEW_ASIDE}]`) != null;
