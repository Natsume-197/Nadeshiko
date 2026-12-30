import { useEventListener } from '@vueuse/core';
import { ref } from 'vue';
import { placeCard } from '~/utils/cardPlacement';

/** What the card hangs off: an element, or some text that is not one (`utils/wordOnPage.ts`). */
export interface CardAnchorElement extends Pick<Element, 'isConnected' | 'getBoundingClientRect'> {
  vertical?: boolean;
}

/** Read anchor and open state through getters because both can change while the card is open. */
export function useCardPlacement(anchor: () => CardAnchorElement | null, isOpen: () => boolean) {
  const tooltipStyle = ref<Record<string, string>>({});
  // Which side of the token the card hangs off. Decided once when it opens and
  // never revisited -- see `placeTooltip`.
  const tooltipBelow = ref(false);
  /** Where the token was when the card was last moved. */
  let from = { top: 0, left: 0 };

  /**
   * Settle placement before content arrives; see placeCard. Add page scroll offsets so the card
   * scrolls with its sentence without recomputing.
   */
  function placeTooltip(): void {
    const element = anchor();
    if (!element?.isConnected) return;
    const { top, bottom, left, width } = element.getBoundingClientRect();

    const placement = placeCard(
      { top, bottom, left, width, vertical: element.vertical },
      { width: window.innerWidth, height: window.innerHeight },
    );

    from = { top, left };
    tooltipBelow.value = placement.below;
    tooltipStyle.value = {
      left: `${placement.left + window.scrollX}px`,
      top: `${placement.top + window.scrollY}px`,
      maxHeight: `${placement.maxHeight}px`,
    };
  }

  // Re-place an open card when the viewport is resized. One listener serves every
  // sentence on the page, and it fires only on a WIDTH change -- see
  // `onViewportWidthChange` for why a height-only change must not reach here.
  onViewportWidthChange(() => {
    if (!isOpen()) return;
    placeTooltip();
  });

  // The page carries the card with its sentence, but a box that scrolls on its own (a study card) does not.
  useEventListener(
    'scroll',
    ({ target }: Event) => {
      if (!isOpen() || !(target instanceof Element)) return;
      const element = anchor();
      if (!(element instanceof Element) || !target.contains(element)) return;
      const { top, left } = element.getBoundingClientRect();
      tooltipStyle.value = {
        ...tooltipStyle.value,
        left: `${Number.parseFloat(tooltipStyle.value.left ?? '0') + left - from.left}px`,
        top: `${Number.parseFloat(tooltipStyle.value.top ?? '0') + top - from.top}px`,
      };
      from = { top, left };
    },
    { capture: true, passive: true },
  );

  return { tooltipStyle, tooltipBelow, placeTooltip };
}
