/** How long a finger has to stay, and how far it can go meanwhile. */
const HOLD_MS = 450;
const STRAY_PX = 10;

/** Something else to do with a link or a button when a finger stays on it. A finger that comes and goes does what it always
 * did, unless `tap` says that it has been taken care of. The listeners go on the element with `v-on`. */
export function useLongPress(held: () => void, tap: () => boolean = () => false) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let from = { x: 0, y: 0 };
  let finger = false;
  let done = false;
  const stop = () => clearTimeout(timer);
  onBeforeUnmount(stop);

  return {
    pointerdown(event: PointerEvent) {
      stop();
      done = false;
      finger = event.pointerType === 'touch';
      from = { x: event.clientX, y: event.clientY };
      if (!finger) return;
      timer = setTimeout(() => {
        done = true;
        held();
      }, HOLD_MS);
    },
    pointermove(event: PointerEvent) {
      if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > STRAY_PX) stop();
    },
    pointerup: stop,
    pointercancel: stop,
    /** The menu that the browser has for a link. */
    contextmenu(event: Event) {
      if (finger) event.preventDefault();
    },
    clickCapture(event: Event) {
      if (done || (finger && tap())) event.preventDefault();
      done = finger = false;
    },
  };
}
