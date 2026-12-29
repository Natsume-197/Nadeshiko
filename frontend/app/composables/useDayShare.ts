/**
 * How much of a day is done, from 0 to 1, for the bar of a session. Each card that is done brings it its part of what
 * remains, so it ends full whatever happens: with cards that nobody expected it goes on more slowly, and never back. Only
 * an answer taken back does that, to where it was before.
 */
export function useDayShare(state: {
  /** There are no numbers yet. */
  isLoading: () => boolean;
  /** The session went to its end. */
  isOver: () => boolean;
  /** Cards done today, of all the ones of the day. */
  progress: () => { done: number; total: number };
}) {
  const share = ref(0);
  /** Where it was with so many cards done. */
  const places = new Map<number, number>([[0, 0]]);
  let last = 0;

  function move(): void {
    const { done, total } = state.progress();
    if (state.isLoading() || done === last) return;
    if (done < last) share.value = places.get(done) ?? done / total;
    // With no card left it waits: the server may have more, and it would be full too soon.
    else if (done === total) return;
    else share.value += ((1 - share.value) * (done - last)) / (total - last);
    last = done;
    places.set(done, share.value);
  }
  watch([state.progress, state.isLoading], move, { immediate: true });

  return computed(() => (state.isOver() ? 1 : share.value));
}
