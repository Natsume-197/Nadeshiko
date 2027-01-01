<script setup lang="ts">
import type { CardDrag } from '~/utils/cardDrag';
import { CARD_TOUCH, type CardSide } from '~/utils/cardFrame';
import { isShrunk, loadPageAsText, textOfPage } from '~/utils/imitatedPhone';

/**
 * A card drawn by a program that is not ours: a design of the Anki community, or one of the reader's own. It runs in a
 * frame without an origin, on another host: it cannot reach the site or the reader's account. The two only talk by
 * messages (the other end is `cards/page/card.js`).
 */
const props = defineProps<{
  /** The page that draws, next to the files that the card names. For a deck of the reader's, this address opens them. */
  src: string;
  /** Another one whenever the reader wants to see something else. */
  side: CardSide;
  dark: boolean;
  /** Where this device keeps what the reader chooses inside the card. */
  storageKey: string;
  /** What a screen reader hears. */
  label: string;
  /** Pictures of the cards that come next. */
  ahead?: readonly string[];
  /** The keys the page wants, when they are not the usual ones of a review. */
  keys?: readonly string[];
  /** What the card can be dragged with. Without it, nothing. */
  drag?: Pick<CardDrag, 'touch' | 'mouse'>;
  /** How big all of it is. */
  zoom?: number;
  /** As on a phone, wherever it is. */
  phone?: boolean;
  /** Something else is on the table: the page is up, with nothing in it, for when the card comes. */
  idle?: boolean;
}>();
const emit = defineEmits<{
  /** The frame is up: from here on it only has to draw. */
  ready: [];
  shown: [];
  failed: [reason: 'slow' | 'broken'];
  /** The card has a button of its own for its answer. */
  reveal: [];
  /** One of the sounds of the question or of the answer. */
  play: [side: 'q' | 'a', index: number];
  key: [pressed: KeyboardEventInit];
  answer: [side: 'left' | 'right'];
}>();

const LIMIT_MS = 2_000;
/** What a page that draws nothing has to say that it is still there. */
const ANSWER_MS = 1_000;
/** What a card may keep on the device. It writes a few choices; the site's storage is not its own. */
const MAX_KEPT = 64_000;

const frame = ref<HTMLIFrameElement | null>(null);
const ready = ref(false);
/** The card took our page somewhere else, or stopped it. The next side gets another one. */
const lost = ref(false);
const page = ref(0);
/** Of a page that has just gone, browsers no longer say which one it was: it gives this name. */
const id = useId();
const name = computed(() => `${id} ${page.value}`);
let turn = 0;
let limit: ReturnType<typeof setTimeout> | undefined;
let asked: ReturnType<typeof setTimeout> | undefined;

// A page without an origin is `null` to everybody, so the messages go to whoever is in the frame: ours, by its address.
const send = (message: Record<string, unknown>) => frame.value?.contentWindow?.postMessage(message, '*');

/** What the reader chose inside the card (its theme, its buttons), which its frame cannot keep. */
function remembered(): unknown[] {
  try {
    return JSON.parse(localStorage.getItem(props.storageKey) ?? '[]');
  } catch {
    return [];
  }
}
function remember(entries: unknown) {
  try {
    const kept = JSON.stringify(entries) ?? '[]';
    if (kept.length <= MAX_KEPT) localStorage.setItem(props.storageKey, kept);
  } catch {
    // A full storage only costs the choice.
  }
}

/** As when a browser makes a page bigger: the card is drawn for a smaller screen, and fills this one. */
const size = computed(() => {
  const { zoom = 1 } = props;
  if (zoom === 1) return undefined;
  const side = `${100 / zoom}%`;
  return { width: side, height: side, transform: `scale(${zoom})` };
});

/** While a window changes its size, what the frame says of its own comes late. */
const SETTLED_MS = 100;
let settling: ReturnType<typeof setTimeout> | undefined;
/** The same page as text, for whoever works on the site with a phone that Chrome imitates. */
const text = shallowRef(textOfPage(props.src));
async function look(width: number) {
  if (text.value !== null || !isShrunk(props.src, frame.value?.offsetWidth ?? 0, width)) return;
  const { src } = props;
  const loaded = await loadPageAsText(src);
  if (loaded === null || src !== props.src || !frame.value) return;
  text.value = loaded;
  renew();
}
function onSize(width: number) {
  clearTimeout(settling);
  settling = setTimeout(look, ready.value ? SETTLED_MS : 0, width);
}

function platformClass(): string {
  if (window.matchMedia('(pointer: coarse)').matches) return '';
  return /Mac/.test(navigator.platform) ? 'isMac' : /Win/.test(navigator.platform) ? 'isWin' : 'isLin';
}

function draw() {
  const { html, bodyClass, back, isOwn } = props.side;
  if (!ready.value || html === null) return;
  turn += 1;
  const platform = props.phone ? '' : platformClass();
  send({
    type: 'show',
    turn,
    // What is left there would go on sounding.
    html: props.idle ? '' : html,
    bodyClass: [bodyClass, platform, ...(props.dark ? ['nightMode', 'night_mode'] : [])].filter(Boolean).join(' '),
    night: props.dark,
    phone: platform === '',
    back,
    isOwn,
    keys: props.keys && [...props.keys],
    still: !props.drag?.touch,
    mouse: props.drag?.mouse ?? false,
  });
}

function lose() {
  stopClock();
  lost.value = true;
  // The keys would go to whatever is there now.
  frame.value?.blur();
  emit('failed', 'broken');
}
/**
 * The clock runs from when the reader wants the card, whatever it is waiting for. The next one does not start it again:
 * somebody in a hurry would never be told that nothing is drawn.
 */
function expect() {
  if (props.idle) return;
  limit ??= setTimeout(() => {
    limit = undefined;
    // Nothing is drawn in a tab nobody looks at.
    if (document.hidden) return expect();
    emit('failed', 'slow');
    if (!ready.value) return;
    asked = setTimeout(lose, ANSWER_MS);
    send({ type: 'here' });
  }, LIMIT_MS);
}
function stopClock() {
  clearTimeout(limit);
  clearTimeout(asked);
  limit = undefined;
}

/** A press counts for some seconds. In Safari, for as many pages as a card asks for with it. */
const BETWEEN_PAGES_MS = 2_000;
let openedAt = 0;
function openPage(url: string) {
  // A press on the card counts here too. Without one, the card would be opening pages by itself.
  if (navigator.userActivation?.isActive === false || Date.now() - openedAt < BETWEEN_PAGES_MS) return;
  if (!/^https?:\/\//.test(url)) return;
  openedAt = Date.now();
  window.open(url, '_blank', 'noopener,noreferrer');
}

type Message = Record<string, unknown> & { nadeshikoCard?: boolean; type?: string };
const isSide = (value: unknown): value is 'left' | 'right' => value === 'left' || value === 'right';

function onMessage({ source, data }: MessageEvent<Message>) {
  if (!data?.nadeshikoCard) return;
  if (data.type === 'left' && data.name === name.value) return lose();
  if (!frame.value || source !== frame.value.contentWindow) return;
  switch (data.type) {
    case 'ready':
      // The card loaded it again, and would each time that it is drawn.
      if (lost.value) return;
      send({ type: 'storage', entries: remembered(), name: name.value });
      ready.value = true;
      emit('ready');
      break;
    case 'size':
      onSize(Number(data.width));
      break;
    case 'here':
      clearTimeout(asked);
      break;
    case 'shown':
    case 'failed':
      stopClock();
      // It is still busy with one that the reader has left behind.
      if (data.turn !== turn) return expect();
      if (data.type === 'failed') return emit('failed', 'broken');
      lost.value = false;
      emit('shown');
      break;
    case 'storage':
      remember(data.entries);
      break;
    case 'play':
      emit('play', data.side === 'q' ? 'q' : 'a', Number(data.index));
      break;
    case 'link':
      openPage(String(data.url));
      break;
    case 'reveal':
      emit('reveal');
      break;
    case 'key':
      emit('key', data as KeyboardEventInit);
      break;
    case 'touch':
      // For whoever listens on the page, like a key.
      frame.value.dispatchEvent(new Event(CARD_TOUCH, { bubbles: true }));
      break;
    case 'answer':
      if (isSide(data.side)) emit('answer', data.side);
  }
}

/** Another page in the frame, which says when it is there. */
function renew() {
  stopClock();
  ready.value = lost.value = false;
  page.value += 1;
  expect();
}
watch([() => props.side, () => props.dark, () => props.idle], ([side, , isIdle], [before, , wasIdle]) => {
  if (isIdle) {
    stopClock();
    if (!wasIdle && !lost.value) draw();
    return;
  }
  if (lost.value) return renew();
  if (wasIdle || before.html !== null || side.html === null) expect();
  draw();
});
watch(ready, draw);
watch(
  () => props.src,
  (src) => {
    text.value = textOfPage(src);
    renew();
  },
);
watch([() => props.ahead, ready], () => {
  if (ready.value) send({ type: 'pictures', urls: [...(props.ahead ?? [])] });
});

onMounted(() => {
  window.addEventListener('message', onMessage);
  expect();
});
onBeforeUnmount(() => {
  stopClock();
  clearTimeout(settling);
  window.removeEventListener('message', onMessage);
});

defineExpose({
  /** Given to a page that is still on its way, the focus would never reach it. */
  focus: () => ready.value && frame.value?.focus({ preventScroll: true }),
  /** A key pressed inside, for whoever listens on the page. */
  press: (pressed: KeyboardEventInit) =>
    frame.value?.dispatchEvent(new KeyboardEvent('keydown', { ...pressed, bubbles: true, cancelable: true })),
});
</script>

<template>
  <iframe
    v-show="!lost"
    ref="frame"
    :key="page"
    class="card-frame ph-no-capture"
    :style="size"
    :src="text ?? src"
    :sandbox="text === null ? 'allow-scripts' : undefined"
    allow="autoplay"
    referrerpolicy="no-referrer"
    :title="label"
    data-testid="study-frame"
  />
</template>

<style scoped>
.card-frame {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  transform-origin: 0 0;
}
</style>
