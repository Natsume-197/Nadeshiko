<script setup lang="ts">
import type { DictionaryMessage, Told } from 'nanahoshi-reader-app';
import type { CardAnchorElement } from '~/composables/useCardPlacement';
import { useReaderColors } from '~/composables/useReaderColors';
import { useReaderSettings } from '~/composables/useReaderSettings';
import { handleApiError } from '~/utils/apiError';
import { isDarkColor } from '~/utils/isDarkColor';
import { buildWordSearchPath } from '~/utils/routes';
import type { SlimToken } from '~/utils/tokenEnrichment';
import { wordOnPage } from '~/utils/wordOnPage';

/**
 * Our word card over an open book. The reader hands over the sentence that was tapped and where it is on the page; the
 * card is the one of every sentence of the site, hanging off that word. It also says how to colour the words of the
 * book. There is one for each open book (`pages/reader.vue`).
 */
const props = defineProps<{ tell: (message: DictionaryMessage) => void }>();
defineExpose({ hear });

type Tapped = Extract<Told, { type: 'reader:sentence' }>;

const localePath = useLocalePath();
const { isTokenTooltipOpen, dismissTokenTooltips } = useDropdownState();
const { sounds, common, change } = useReaderSettings((message) => props.tell(message));
const colors = useReaderColors((message) => props.tell(message), common);

/** The words of the last sentence, for the next one that is tapped in it. */
const sentence = shallowRef<{ text: string; tokens: SlimToken[] }>({ text: '', tokens: [] });
const card = ref<{ allowSound: () => void } | null>(null);
const anchor = shallowRef<CardAnchorElement | null>(null);
const words = ref<HTMLElement | null>(null);
/** What was tapped last, until its card is closed. */
let asked: Tapped | null = null;
/** Under the tapped letter, while the words of its sentence are on their way. */
const waiting = shallowRef<{ left: string; top: string } | null>(null);

function hear(message: Told) {
  if (message.type === 'reader:sentence') {
    // Now, because this is still the tap: the word is known later.
    if (sounds.value) card.value?.allowSound();
    void show(message);
  } else if (message.type === 'reader:close') hide();
  else if (message.type === 'reader:colors-need') colors.help();
  else if (message.type === 'reader:setting') change(message.id, message.value);
  else if (message.type === 'reader:text') void colors.findWords(message.id, message.sentences);
  else void colors.paintKeys(message.keys, isDarkColor(message.background));
}

async function show(tapped: Tapped) {
  asked = tapped;
  try {
    if (sentence.value.text !== tapped.sentence) {
      const letter = tapped.range?.(tapped.offset, tapped.offset + 1)?.getBoundingClientRect();
      waiting.value = letter ? { left: `${letter.left + letter.width / 2}px`, top: `${letter.bottom}px` } : null;
      const { tokens } = await $fetch('/api/dictionary/sentence', {
        method: 'POST',
        body: { sentence: tapped.sentence },
      });
      if (asked !== tapped) return;
      waiting.value = null;
      sentence.value = { text: tapped.sentence, tokens };
    }
  } catch (error) {
    if (asked !== tapped) return;
    handleApiError('reader:sentence-failed', error, { toastKey: 'tokenTooltip.sentenceFailed' });
    leave();
    return;
  }
  const word = sentence.value.tokens.find(({ b, e }) => b <= tapped.offset && tapped.offset < e);
  if (word && tapped.range) {
    anchor.value = wordOnPage(tapped.range, { start: word.b, end: word.e }, tapped.offset);
    await nextTick();
    if (asked !== tapped) return;
    words.value?.querySelector<HTMLElement>(`[data-token="${word.b}"][role="button"]`)?.click();
  }
  // Nothing to say about a number or a sign.
  if (word && isTokenTooltipOpen.value) props.tell({ type: 'reader:word', id: tapped.id, start: word.b, end: word.e });
  else leave();
}

/** The reader has left the word: another page, or a tap beside it. */
function hide() {
  asked = null;
  waiting.value = null;
  dismissTokenTooltips();
}

/** The card is closed, or there was none: the reader has to unmark the word. */
function leave() {
  if (!asked) return;
  asked = null;
  waiting.value = null;
  props.tell({ type: 'reader:close' });
}
watch(isTokenTooltipOpen, (isOpen) => {
  if (!isOpen) leave();
});

function search(word: string, options?: { contains?: boolean }) {
  const path = localePath(buildWordSearchPath(word));
  window.open(options?.contains ? `${path}?match=contains` : path, '_blank', 'noopener');
}

onMounted(() => void colors.offer());
onBeforeUnmount(dismissTokenTooltips);
</script>

<template>
  <!-- Only its card is seen. The words are the ones of the book, so no session recording may have them. -->
  <div ref="words" class="ph-no-capture" hidden>
    <SearchSegmentTokenText
      ref="card"
      :tokens="sentence.tokens"
      :anchor="anchor"
      :sounds="sounds"
      disable-prefetch
      @token-click="search"
    />
  </div>
  <Teleport to="body">
    <div v-if="waiting" role="status" class="reader-word-waiting" :style="waiting">
      <span class="nd-ring-spinner size-4" aria-hidden="true" />
      <span class="sr-only">{{ $t('common.loading') }}</span>
    </div>
  </Teleport>
</template>

<style scoped>
.reader-word-waiting {
  position: fixed;
  z-index: 70;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  margin: 6px 0 0 -16px;
  border: 1px solid var(--line);
  border-radius: 9999px;
  background: var(--surface);
  color: var(--ink-muted);
  /* The answer usually comes before anybody misses it. */
  animation: reader-word-waiting 0s 0.3s both;
}

@keyframes reader-word-waiting {
  from {
    visibility: hidden;
  }
}
</style>
