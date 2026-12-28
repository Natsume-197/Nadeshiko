import { useEventListener } from '@vueuse/core';

/** Pressed this long, a row on a touch screen follows the finger. */
const HOLD_MS = 350;
/** A finger that moves more than this before that is scrolling. */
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
 * Puts the rows of a list in another order: dragged by their handle with a mouse or a finger, held for a moment on a touch
 * screen wherever they are pressed, or moved with the arrow keys on the handle. The rows have `data-drag`, and the handles
 * `data-grip` with all that is in `grip`.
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

  function onPointerdown(event: PointerEvent): void {
    const handle = event.currentTarget as HTMLElement;
    const row = handle.closest<HTMLElement>('[data-drag]');
    if (event.button !== 0 || !row) return;
    event.preventDefault();
    begin(row, event.clientY);
    const over = new AbortController();
    const { signal } = over;
    const finish = (isDone: boolean) => {
      over.abort();
      end(isDone);
    };
    window.addEventListener('pointermove', (move) => follow(move.clientY), { signal });
    window.addEventListener('pointerup', () => finish(true), { signal });
    window.addEventListener('pointercancel', () => finish(false), { signal });
  }

  async function onKeydown(event: KeyboardEvent): Promise<void> {
    const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    const row = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-drag]');
    if (!by || !row) return;
    event.preventDefault();
    const rows = rowsOf();
    const from = rows.indexOf(row);
    if (from + by < 0 || from + by >= rows.length) return;
    move(from, from + by);
    await nextTick();
    // The row has moved, and what had the focus lost it on the way.
    rowsOf()[from + by]?.querySelector<HTMLElement>('[data-grip]')?.focus();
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
      if (!isOn() || event.touches.length !== 1 || !touch || !row || target.closest('[data-grip]')) return;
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

  return { grip: { onPointerdown, onKeydown } };
}
