import { useEventListener } from '@vueuse/core';

/** Pressed this long, a row on a touch screen follows the finger. */
const HOLD_MS = 350;
/** A finger that moves more than this before that is scrolling, and a mouse that does is not just clicking. */
const STILL_PX = 8;
/** This close to the top or the bottom of what scrolls, the list goes on by itself. */
const EDGE_PX = 64;

interface Drag {
  row: HTMLElement;
  rows: HTMLElement[];
  boxes: Array<{ top: number; height: number }>;
  gap: number;
  from: number;
  to: number;
  startY: number;
  y: number;
  scroller: Element;
  scrolled: number;
  frame: number;
}

const isScroller = (element: Element) =>
  element.scrollHeight > element.clientHeight && /auto|scroll/.test(getComputedStyle(element).overflowY);
function scrollerOf(element: Element): Element {
  for (let one = element.parentElement; one; one = one.parentElement) if (isScroller(one)) return one;
  return document.scrollingElement ?? document.documentElement;
}

/**
 * Puts the rows of a list in another order: dragged with a mouse from anywhere in them, or held for a moment on a touch
 * screen. The rows have `data-drag`. Where nothing else moves them without a pointer, a button of each row can do it with
 * the arrow keys: it has `data-keys` and all that is in `keys`.
 */
export function useDragOrder(
  list: Readonly<Ref<HTMLElement | null>>,
  { isOn, move }: { isOn: () => boolean; move: (from: number, to: number) => void },
) {
  let drag: Drag | null = null;
  let held: { x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;

  const rowsOf = () => [...(list.value?.querySelectorAll<HTMLElement>(':scope > [data-drag]') ?? [])];

  /** The row under the pointer, and the others out of its way. */
  function place(): void {
    if (!drag) return;
    const { boxes, from, row, rows, gap } = drag;
    const [own, first, last] = [boxes[from], boxes[0], boxes.at(-1)];
    if (!own || !first || !last) return;
    const wanted = drag.y - drag.startY + drag.scroller.scrollTop - drag.scrolled;
    const by = Math.min(last.top + last.height - own.height - own.top, Math.max(first.top - own.top, wanted));
    const [top, bottom] = [own.top + by, own.top + by + own.height];
    const middles = boxes.map((box) => box.top + box.height / 2);
    const below = middles.filter((middle, i) => i > from && bottom > middle).length;
    const above = middles.filter((middle, i) => i < from && top < middle).length;
    const to = from + below - above;
    drag.to = to;
    row.style.transform = `translateY(${by}px)`;
    const step = own.height + gap;
    rows.forEach((other, i) => {
      if (other === row) return;
      const shift = i > from && i <= to ? -step : i < from && i >= to ? step : 0;
      other.style.transform = shift === 0 ? '' : `translateY(${shift}px)`;
    });
  }

  function roll(): void {
    if (!drag) return;
    const { scroller, y } = drag;
    const isPage = scroller === document.scrollingElement;
    const { top, bottom } = isPage ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
    const speed = Math.min(0, y - top - EDGE_PX) + Math.max(0, y - bottom + EDGE_PX);
    if (speed !== 0) {
      scroller.scrollTop += speed / 6;
      place();
    }
    drag.frame = requestAnimationFrame(roll);
  }

  function begin(row: HTMLElement, y: number): void {
    const rows = rowsOf();
    const from = rows.indexOf(row);
    if (from < 0 || rows.length < 2) return;
    const boxes = rows.map((one) => one.getBoundingClientRect()).map(({ top, height }) => ({ top, height }));
    const scroller = scrollerOf(row);
    drag = {
      row,
      rows,
      boxes,
      gap: (boxes[1]?.top ?? 0) - (boxes[0]?.top ?? 0) - (boxes[0]?.height ?? 0),
      from,
      to: from,
      startY: y,
      y,
      scroller,
      scrolled: scroller.scrollTop,
      frame: requestAnimationFrame(roll),
    };
    row.toggleAttribute('data-dragged', true);
    list.value?.toggleAttribute('data-dragging', true);
  }
  function follow(y: number): void {
    if (!drag) return;
    drag.y = y;
    place();
  }
  function end(isDone: boolean): void {
    if (!drag) return;
    const { rows, row, from, to, frame } = drag;
    drag = null;
    cancelAnimationFrame(frame);
    list.value?.removeAttribute('data-dragging');
    row.removeAttribute('data-dragged');
    for (const one of rows) one.style.transform = '';
    if (isDone && from !== to) move(from, to);
  }

  /** Follows the pointer that is down. `before` can begin the drag with each of its moves until there is one. */
  function untilLetGo(before: (event: PointerEvent) => void): void {
    const over = new AbortController();
    const { signal } = over;
    const finish = (isDone: boolean) => {
      over.abort();
      if (drag) skipClick();
      end(isDone);
    };
    window.addEventListener(
      'pointermove',
      (event) => {
        if (!drag) before(event);
        follow(event.clientY);
      },
      { signal },
    );
    window.addEventListener('pointerup', () => finish(true), { signal });
    window.addEventListener('pointercancel', () => finish(false), { signal });
    // Neither the text of the row nor its links and pictures are what is being dragged.
    for (const name of ['selectstart', 'dragstart']) {
      window.addEventListener(name, (event) => event.preventDefault(), { signal });
    }
  }
  /** The click that comes with letting go of a row does not press what is in it. */
  function skipClick(): void {
    const skip = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('click', skip, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', skip, { capture: true }));
  }

  useEventListener(list, 'pointerdown', (event: PointerEvent) => {
    const target = event.target as HTMLElement;
    const row = target.closest<HTMLElement>('[data-drag]');
    if (event.pointerType !== 'mouse' || event.button !== 0 || !isOn()) return;
    // A row of a list inside of this one is for that list.
    if (!row || !rowsOf().includes(row)) return;
    const { clientX: x, clientY: y } = event;
    untilLetGo((move) => {
      if (Math.hypot(move.clientX - x, move.clientY - y) > STILL_PX) begin(row, y);
    });
  });

  async function onKeydown(event: KeyboardEvent): Promise<void> {
    const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    const row = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-drag]');
    if (!by || !row || !isOn()) return;
    event.preventDefault();
    const rows = rowsOf();
    const from = rows.indexOf(row);
    if (from + by < 0 || from + by >= rows.length) return;
    move(from, from + by);
    await nextTick();
    // The row has moved, and what had the focus lost it on the way.
    rowsOf()[from + by]?.querySelector<HTMLElement>('[data-keys]')?.focus();
  }

  const letGo = () => {
    if (held) clearTimeout(held.timer);
    held = null;
  };
  useEventListener(
    list,
    'touchstart',
    (event: TouchEvent) => {
      letGo();
      const [touch] = event.touches;
      const target = event.target as HTMLElement;
      const row = target.closest<HTMLElement>('[data-drag]');
      if (!isOn() || event.touches.length !== 1 || !touch || !row) return;
      const { clientX: x, clientY: y } = touch;
      const timer = setTimeout(() => {
        begin(row, y);
        navigator.vibrate?.(10);
      }, HOLD_MS);
      held = { x, y, timer };
    },
    { passive: true },
  );
  useEventListener(
    list,
    'touchmove',
    (event: TouchEvent) => {
      const [touch] = event.touches;
      if (!held || !touch) return;
      if (drag) {
        event.preventDefault();
        follow(touch.clientY);
      } else if (Math.hypot(touch.clientX - held.x, touch.clientY - held.y) > STILL_PX) letGo();
    },
    { passive: false },
  );
  useEventListener(list, ['touchend', 'touchcancel'], (event: TouchEvent) => {
    const wasDragged = held !== null && drag !== null;
    letGo();
    if (!wasDragged) return;
    // What is under the finger is not pressed.
    event.preventDefault();
    end(event.type === 'touchend');
  });
  // The menu of a link would open over the row that has just been picked up.
  useEventListener(list, 'contextmenu', (event: Event) => {
    if (held) event.preventDefault();
  });
  onScopeDispose(() => {
    letGo();
    end(false);
  });

  return { keys: { onKeydown } };
}
