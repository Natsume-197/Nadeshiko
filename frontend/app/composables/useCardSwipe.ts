/** Distance, in px, from which letting go of the card answers it. */
const SWIPE_ANSWER_PX = 90;
/** Movement that tells a swipe from a tap. */
const SWIPE_START_PX = 12;

/**
 * Drags a card sideways to answer it: right for "Knew it", left for "Didn't know". A drag never counts as a tap on
 * what lies under the finger, and scrolling up and down stays the browser's.
 */
export function useCardSwipe(options: { enabled: () => boolean; onAnswer: (side: 'left' | 'right') => void }) {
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
    // A mouse selects text by dragging; it has the buttons and the keyboard to answer.
    if (!options.enabled() || event.pointerType === 'mouse' || !event.isPrimary) return;
    start = { id: event.pointerId, x: event.clientX, y: event.clientY };
  }

  function onPointermove(event: PointerEvent) {
    if (!start || event.pointerId !== start.id) return;
    const dx = event.clientX - start.x;
    if (!dragging.value) {
      if (Math.abs(dx) < SWIPE_START_PX) return;
      if (Math.abs(event.clientY - start.y) > Math.abs(dx)) {
        start = null;
        return;
      }
      dragging.value = true;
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

  /** The click a browser sends after a drag. */
  function onClickCapture(event: MouseEvent) {
    if (!justDragged) return;
    justDragged = false;
    event.preventDefault();
    event.stopPropagation();
  }

  return { offset, dragging, side, onPointerdown, onPointermove, onPointerup, onPointercancel: reset, onClickCapture };
}
