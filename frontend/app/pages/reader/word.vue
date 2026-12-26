<script setup lang="ts">
import type { SlimToken } from '~/utils/tokenEnrichment';
import { SENTENCE_MAX, readerOrigin } from '#shared/utils/readerPanel';
import { useReaderColors } from '~/composables/useReaderColors';
import { buildWordSearchPath } from '~/utils/routes';

/**
 * The word panel of the reader's web (`nanahoshi-reader/modules/words`), shown in its frame: it is sent the sentence
 * of a book and where it was tapped, and shows our word card. It also says how the words of the book are coloured.
 */
definePageMeta({ layout: false, robots: false });

const { t } = useI18n();
const localePath = useLocalePath();
useSeoMeta({ title: () => t('navbar.buttons.reader') });
useHead({ htmlAttrs: { class: 'nd-reader-panel' } });

const origin = readerOrigin(useRuntimeConfig().public.readerOrigin);
if (!origin) throw createError({ statusCode: 404, statusMessage: 'Page Not Found', fatal: true });

interface Asked {
  id: number;
  sentence: string;
  offset: number;
}

const asked = shallowRef<Asked | null>(null);
const tokens = shallowRef<SlimToken[]>([]);
const failed = ref(false);
const sentenceRef = ref<HTMLElement | null>(null);

function tell(message: Record<string, unknown>) {
  if (origin && window.parent !== window) window.parent.postMessage(message, origin);
}

const colors = useReaderColors(tell);

function readAsked(data: unknown): Asked | null {
  const { type, id, sentence, offset } = (data ?? {}) as Record<string, unknown>;
  if (type !== 'reader:sentence' || typeof id !== 'number' || typeof sentence !== 'string') return null;
  if (!sentence || sentence.length > SENTENCE_MAX || !Number.isInteger(offset)) return null;
  return { id, sentence, offset: offset as number };
}

/** The panel takes the colour of the book's page, whatever theme the site has here. Returns whether that is dark. */
function matchBook(background: unknown): boolean {
  const root = document.documentElement;
  if (typeof background !== 'string' || !CSS.supports('color', background)) return root.dataset.theme !== 'light';
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d');
  if (!context) return true;
  context.fillStyle = background;
  context.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data;
  const dark = red * 0.299 + green * 0.587 + blue * 0.114 < 128;
  root.dataset.theme = dark ? 'dark' : 'light';
  root.style.setProperty('--background', background);
  return dark;
}

async function show(request: Asked) {
  // Another word of the same sentence needs no new parse.
  const known = asked.value?.sentence === request.sentence && tokens.value.length > 0;
  asked.value = request;
  failed.value = false;
  if (!known) {
    tokens.value = [];
    try {
      const answer = await $fetch('/api/dictionary/sentence', { method: 'POST', body: { sentence: request.sentence } });
      if (asked.value !== request) return;
      tokens.value = answer.tokens;
    } catch {
      if (asked.value === request) failed.value = true;
      return;
    }
  }
  await nextTick();
  const token = tokens.value.find(({ b, e }) => b <= request.offset && request.offset < e);
  if (!token) return;
  tell({ type: 'reader:word', id: request.id, start: token.b, end: token.e });
  sentenceRef.value?.querySelector<HTMLElement>(`[data-token="${token.b}"][role="button"]`)?.click();
}

function onMessage(event: MessageEvent) {
  if (event.origin !== origin || event.source !== window.parent) return;
  const dark = matchBook(event.data?.background);
  const request = readAsked(event.data);
  if (request) void show(request);
  else if (event.data?.type === 'reader:text') void colors.findWords(event.data.id, event.data.sentences);
  else if (event.data?.type === 'reader:keys') void colors.paintKeys(event.data.keys, dark);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') tell({ type: 'reader:close' });
}

function openOutside(path: string) {
  window.open(path, '_blank', 'noopener');
}

// The card's links lead to whole pages of the site, which do not fit here.
onBeforeRouteLeave((to) => {
  openOutside(to.fullPath);
  return false;
});

onMounted(() => {
  window.addEventListener('message', onMessage);
  window.addEventListener('keydown', onKeydown);
  tell({ type: 'reader:ready' });
  void colors.offer();
});
onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage);
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <main class="shrink-0 px-4 pb-3">
    <h1 class="sr-only">{{ $t('navbar.buttons.reader') }}</h1>
    <p v-if="asked" ref="sentenceRef" lang="ja" class="max-h-28 overflow-y-auto text-lg leading-9 text-ink">
      <SearchSegmentTokenText
        v-if="tokens.length > 0"
        :key="asked.id"
        :tokens="tokens"
        disable-prefetch
        @token-click="(word: string) => openOutside(localePath(buildWordSearchPath(word)))"
      />
      <template v-else>{{ asked.sentence }}</template>
    </p>
    <p v-if="failed" role="alert" class="mt-3 text-sm text-ink-muted">{{ $t('tokenTooltip.sentenceFailed') }}</p>
  </main>
</template>

<style>
/* Here the card is the rest of the panel, not a box floating over a page. */
.nd-reader-panel {
  scrollbar-gutter: auto;
}

.nd-reader-panel body {
  display: flex;
  flex-direction: column;
  height: 100dvh;
  overflow: hidden;
}

.nd-reader-panel body > .token-tooltip {
  position: static;
  flex: 1 1 auto;
  width: auto;
  min-height: 0;
  /* The placement of the floating card limits its height inline. */
  max-height: none !important;
  transform: none;
  background: transparent;
  border-width: 1px 0 0;
  border-radius: 0;
  box-shadow: none;
}

.nd-reader-panel body > .token-tooltip > .token-tooltip__body {
  flex-grow: 1;
}
</style>
