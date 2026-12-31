/** What the pointer only passes over has it for less than this. */
const STAY_MS = 65;

/** Says that a link is about to be pressed, for what it opens to be on its way: the pointer stays on it, or the keyboard
 * does. A finger that begins to scroll leaves it before. The listeners go on the element with `v-on`. */
export function useHoverIntent(stays: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const leave = () => clearTimeout(timer);
  const enter = () => {
    leave();
    timer = setTimeout(stays, STAY_MS);
  };
  onBeforeUnmount(leave);

  return { pointerenter: enter, focus: enter, pointerleave: leave, blur: leave };
}
