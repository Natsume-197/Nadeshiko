/** The bar or the day of a chart that its reader points at, or goes to with the arrows. Each of them has its number in
 * `data-mark`. `picked` is whoever's shows what it says. */
export function usePickedMark(
  picked: Ref<number | null>,
  ends: () => { first: number; last: number; now: number },
  steps: Readonly<Record<string, number>>,
) {
  function pick(event: PointerEvent) {
    // A finger that slides goes on being of the mark it began on.
    const under = document.elementFromPoint?.(event.clientX, event.clientY) ?? event.target;
    const mark = (under as HTMLElement | null)?.closest<HTMLElement>('[data-mark]')?.dataset.mark;
    if (mark) picked.value = Number(mark);
  }
  /** A finger leaves by lifting, and what it picked is still being read. */
  function leave(event: PointerEvent) {
    if (event.pointerType === 'mouse') picked.value = null;
  }
  function step(event: KeyboardEvent) {
    const by = steps[event.key];
    if (!by) return;
    const { first, last, now } = ends();
    event.preventDefault();
    picked.value = Math.min(last, Math.max(first, (picked.value ?? now) + by));
  }
  function blur() {
    picked.value = null;
  }

  return { on: { pointermove: pick, pointerdown: pick, pointerleave: leave, keydown: step, blur } };
}
