/** Distance, in px, from which letting go of the card answers it. */
const SWIPE_ANSWER_PX = 90;
/** Movement that tells a swipe from a tap. */
const SWIPE_START_PX = 12;

/**
 * Drags a card sideways to answer it. A drag never counts as a tap on what lies under the finger, and scrolling up and
 * down stays the browser's.
 */
export function useCardSwipe(options: {
  /** Whether it can be dragged now, with the mouse or with a finger or a pen. */
  enabled: (withMouse: boolean) => boolean;
  onAnswer: (side: 'left' | 'right') => void;
}) {
  const offset = ref(0);
  const dragging = ref(false);
  let start: { id: number; x: number; y: number } | null = null;
  let justDragged = false;

  const side = computed<'left' | 'right' | null>(() => {
    if (Math.abs(offset.value) < SWIPE_ANSWER_PX) return null;
    return offset.value > 0 ? 'right' : 'left';
  });

  function reset() {
    start = null;
    dragging.value = false;
    offset.value = 0;
  }

  function onPointerdown(event: PointerEvent) {
    justDragged = false;
    const withMouse = event.pointerType === 'mouse';
    if (!event.isPrimary || (withMouse && event.button !== 0) || !options.enabled(withMouse)) return;
    start = { id: event.pointerId, x: event.clientX, y: event.clientY };
  }

  function onPointermove(event: PointerEvent) {
    if (!start || event.pointerId !== start.id) return;
    // The button was let go somewhere else.
    if (event.pointerType === 'mouse' && event.buttons === 0) return reset();
    const dx = event.clientX - start.x;
    if (!dragging.value) {
      if (Math.abs(dx) < SWIPE_START_PX) return;
      if (Math.abs(event.clientY - start.y) > Math.abs(dx)) {
        start = null;
        return;
      }
      dragging.value = true;
      // What the mouse had begun to select on its way here.
      if (event.pointerType === 'mouse') getSelection()?.removeAllRanges();
      (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    }
    offset.value = dx;
  }

  function onPointerup(event: PointerEvent) {
    if (!start || event.pointerId !== start.id) return;
    const answered = dragging.value ? side.value : null;
    justDragged = dragging.value;
    reset();
    if (answered) options.onAnswer(answered);
  }

  /** A mouse would take a picture or a link with it, and leave the card behind. */
  function onDragstart(event: Event) {
    if (start) event.preventDefault();
  }

  /** The click a browser sends after a drag. */
  function onClickCapture(event: MouseEvent) {
    if (!justDragged) return;
    justDragged = false;
    event.preventDefault();
    event.stopPropagation();
  }

  return {
    offset,
    dragging,
    side,
    onPointerdown,
    onPointermove,
    onPointerup,
    onPointercancel: reset,
    onDragstart,
    onClickCapture,
  };
}
