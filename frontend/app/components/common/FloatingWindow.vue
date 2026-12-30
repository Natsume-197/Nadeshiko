<script setup lang="ts">
import { mdiArrowLeft, mdiChevronUp, mdiClose } from '@mdi/js';
import { useEventListener } from '@vueuse/core';

/** A window that floats over the page without stopping it, to see there what each setting does. It moves by its head and
 * folds into it. On a phone it is a sheet as tall as what it holds, which goes away downwards: under what is there, or, with
 * `over`, over the foot of the page. */
const props = defineProps<{ title: string; back?: boolean; over?: boolean }>();
const emit = defineEmits<{ close: []; back: []; escape: [] }>();
const folded = defineModel<boolean>('folded', { default: false });

const { t } = useI18n();
const id = useId();
const { isAnyModalOpen } = useModalState();
const { openDropdownId, isTokenTooltipOpen } = useDropdownState();

const root = useTemplateRef<HTMLElement>('root');
const body = useTemplateRef<HTMLElement>('body');
const opener = import.meta.client ? (document.activeElement as HTMLElement | null) : null;
let hadFocus = false;
onMounted(() => root.value?.focus({ preventScroll: true }));
onBeforeUnmount(() => {
  hadFocus = root.value?.contains(document.activeElement) ?? false;
});
onUnmounted(() => {
  if (hadFocus && opener?.isConnected) opener.focus({ preventScroll: true });
});
watch(
  () => [props.title, props.back],
  async () => {
    await nextTick();
    body.value?.scrollTo?.({ top: 0 });
    // What was pressed to come here may have gone.
    if (document.activeElement === document.body) root.value?.focus({ preventScroll: true });
  },
);

// Before the page hears it: a review would be left.
useEventListener(
  document,
  'keydown',
  (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (isAnyModalOpen.value || openDropdownId.value || isTokenTooltipOpen.value) return;
    event.preventDefault();
    emit('escape');
  },
  { capture: true },
);

const EDGE = 8;
const HEAD = 44;
/** What there is in sight of it, wherever it goes. */
const LEAST = 220;
const moved = ref({ x: 0, y: 0 });
const isMoving = ref(false);
const isSheet = () => root.value !== null && getComputedStyle(root.value).getPropertyValue('--sheet').trim() === '1';
const within = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value));
function moveTo(x: number, y: number) {
  const box = root.value?.getBoundingClientRect();
  if (!box) return;
  const left = box.left - moved.value.x;
  const top = box.top - moved.value.y;
  const least = folded.value ? HEAD : LEAST;
  moved.value = {
    x: within(x, EDGE - left, window.innerWidth - EDGE - box.width - left),
    y: within(y, EDGE - top, window.innerHeight - EDGE - least - top),
  };
}
/** In a smaller window it could be out of sight, and also when it takes more room than before. */
async function stayInSight() {
  await nextTick();
  if (isSheet()) moved.value = { x: 0, y: 0 };
  else moveTo(moved.value.x, moved.value.y);
}
useEventListener('resize', stayInSight);
watch(folded, stayInSight);

/** How far down a sheet goes away when it is let go, in parts of its height, and how fast, in px a ms. */
const AWAY = 0.25;
const FLICK = 0.5;
function drag(event: PointerEvent) {
  const box = root.value?.getBoundingClientRect();
  if (!box || event.button !== 0 || (event.target as Element).closest('button')) return;
  const head = event.currentTarget as HTMLElement;
  const from = { ...moved.value };
  const asSheet = isSheet();
  let last = { y: event.clientY, at: event.timeStamp, speed: 0 };
  head.setPointerCapture(event.pointerId);
  isMoving.value = true;
  const move = ({ clientX, clientY, timeStamp }: PointerEvent) => {
    const y = from.y + clientY - event.clientY;
    if (!asSheet) return moveTo(from.x + clientX - event.clientX, y);
    moved.value = { x: 0, y: Math.max(0, y) };
    if (timeStamp > last.at) last = { y: clientY, at: timeStamp, speed: (clientY - last.y) / (timeStamp - last.at) };
  };
  const stop = ({ type }: PointerEvent) => {
    head.removeEventListener('pointermove', move);
    head.removeEventListener('pointerup', stop);
    head.removeEventListener('pointercancel', stop);
    isMoving.value = false;
    if (!asSheet) return;
    const isAway = moved.value.y > box.height * AWAY || (last.speed > FLICK && moved.value.y > EDGE);
    if (type === 'pointerup' && isAway) emit('close');
    else moved.value = { x: 0, y: 0 };
  };
  head.addEventListener('pointermove', move);
  head.addEventListener('pointerup', stop);
  head.addEventListener('pointercancel', stop);
}
</script>

<template>
  <aside
    ref="root"
    class="floating-window"
    :class="{ 'is-folded': folded, 'is-inside': back, 'is-over': over, 'is-moving': isMoving }"
    :style="{ '--moved-x': `${moved.x}px`, '--moved-y': `${moved.y}px` }"
    role="dialog"
    tabindex="-1"
    :aria-labelledby="id"
  >
    <header class="floating-window__head" @pointerdown="drag">
      <i class="floating-window__grip" aria-hidden="true" />
      <button v-if="back" type="button" class="nd-study-icon" :aria-label="t('study.window.back')" :title="t('study.window.back')" data-testid="window-back" @click="emit('back')">
        <UiBaseIcon :path="mdiArrowLeft" w="w-5" h="h-5" :size="20" />
      </button>
      <h2 :id="id">{{ title }}</h2>
      <button type="button" class="nd-study-icon floating-window__fold" :aria-expanded="!folded" :aria-label="t(folded ? 'study.card.unfold' : 'study.card.fold')" :title="t(folded ? 'study.card.unfold' : 'study.card.fold')" data-testid="window-fold" @click="folded = !folded">
        <UiBaseIcon :path="mdiChevronUp" w="w-5" h="h-5" :size="20" />
      </button>
      <button type="button" class="nd-study-icon floating-window__close" :aria-label="t('study.close')" :title="t('study.close')" data-testid="window-close" @click="emit('close')">
        <UiBaseIcon :path="mdiClose" w="w-5" h="h-5" :size="19" />
      </button>
    </header>
    <div ref="body" class="floating-window__body"><slot /></div>
  </aside>
</template>

<style scoped>
.floating-window {
  --top: 72px;

  position: fixed;
  z-index: 40;
  top: var(--top);
  right: 16px;
  display: flex;
  width: 400px;
  /* Lower on the screen there is less room for it. */
  max-height: calc(100dvh - var(--top) - 16px - var(--moved-y));
  flex-direction: column;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--ink) 18%, var(--background));
  border-radius: 16px;
  background: var(--background);
  box-shadow: 0 25px 50px -12px rgb(0 0 0 / 0.5);
  color: var(--ink);
  transform: translate(var(--moved-x), var(--moved-y));
}

.floating-window.is-folded {
  width: 260px;
}

/* Over whatever a page has in its corners. */
.floating-window.is-over {
  z-index: 55;
}

.floating-window:focus {
  outline: none;
}

.floating-window__grip {
  display: none;
}

.floating-window__head {
  display: grid;
  height: 44px;
  flex-shrink: 0;
  grid-template-columns: 32px minmax(0, 1fr) 32px 32px;
  align-items: center;
  padding-inline: 8px;
  border-bottom: 1px solid var(--study-line);
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.is-moving .floating-window__head {
  cursor: grabbing;
}

.is-folded .floating-window__head {
  border-bottom-color: transparent;
}

.floating-window__head h2 {
  overflow: hidden;
  grid-column: 2;
  /* As far from both sides. */
  padding-inline-start: 32px;
  font-size: 14.5px;
  font-weight: 600;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.is-folded .floating-window__head h2 {
  padding-inline: 4px;
  text-align: start;
}

.is-folded .floating-window__head h2:nth-child(2) {
  grid-column: 1 / 3;
  padding-inline-start: 8px;
}

.is-folded .floating-window__fold > * {
  transform: rotate(180deg);
}

.floating-window__body {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 14px 16px 16px;
  scrollbar-width: thin;
}

.is-folded .floating-window__body {
  display: none;
}

/* A tablet upright has room for it under the card. */
@media (min-width: 761px) and (orientation: portrait) {
  .floating-window {
    --top: 48dvh;
  }
}

/* A phone on its side has room beside the card, but little. */
@media (max-height: 480px) {
  .floating-window {
    --top: 8px;

    right: 8px;
    width: min(46vw, 400px);
  }

  /* The bar of the review takes the whole width again. */
  .floating-window.is-folded {
    --top: 60px;
  }

  .floating-window__head h2 {
    padding-inline-start: 0;
  }
}

@media (max-width: 760px) and (min-height: 481px) {
  .floating-window,
  .floating-window.is-folded {
    position: relative;
    inset: auto;
    width: 100%;
    max-height: 66%;
    flex-shrink: 0;
    border-width: 1px 0 0;
    border-radius: 20px 20px 0 0;
    box-shadow: 0 -10px 30px rgb(0 0 0 / 0.25);

    --sheet: 1;
  }

  .floating-window.is-over {
    position: fixed;
    inset: auto 0 0;
    max-height: 60dvh;
  }

  .floating-window.is-inside {
    max-height: 60%;
  }

  .floating-window__grip {
    position: absolute;
    top: 8px;
    left: 50%;
    display: block;
    width: 84px;
    height: 5px;
    border-radius: 3px;
    background: color-mix(in srgb, var(--ink) 30%, transparent);
    transform: translateX(-50%);
  }

  .floating-window__head {
    height: 62px;
    grid-template-columns: 44px minmax(0, 1fr) 44px;
    padding: 14px 6px 0;
    border: 0;
    cursor: default;
  }

  .floating-window__head h2 {
    padding: 0;
    font-size: 16px;
  }

  .floating-window__head .nd-study-icon {
    width: 44px;
    height: 44px;
  }

  .floating-window__head .floating-window__close {
    grid-column: 3;
  }

  .floating-window__head .floating-window__fold {
    display: none;
  }

  .floating-window .floating-window__body {
    display: block;
    padding: 2px 16px calc(16px + env(safe-area-inset-bottom));
  }
}

@keyframes floating-window-in {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
}

@keyframes floating-sheet-in {
  from {
    transform: translateY(100%);
  }
}

@media (prefers-reduced-motion: no-preference) {
  .floating-window {
    animation: floating-window-in 0.16s ease-out;
  }

  .floating-window__fold > * {
    transition: transform 150ms ease;
  }

  @media (max-width: 760px) and (min-height: 481px) {
    .floating-window {
      animation: floating-sheet-in 0.26s cubic-bezier(0.32, 0.72, 0, 1);
    }

    .floating-window:not(.is-moving) {
      transition: transform 0.26s cubic-bezier(0.32, 0.72, 0, 1);
    }
  }
}
</style>
