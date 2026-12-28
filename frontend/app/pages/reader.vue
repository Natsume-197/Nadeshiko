<script setup lang="ts">
import type { DictionaryMessage, OwnDictionary, ReaderApp, ReaderAppOptions, ReaderView } from 'nanahoshi-reader-app';
import { parseQuery } from 'vue-router';
import type ReaderWordCard from '~/components/reader/WordCard.vue';
import { usePlayerStore } from '~/stores/player';
import { isDarkColor } from '~/utils/isDarkColor';

/**
 * The book reader: a shelf, books and audiobooks that stay in the browser. It is an app of its own that comes already
 * built (`nanahoshi-reader-app`, served as it is from `/_reader/`), drawn inside our page. We give it our colours,
 * language and router, and our word card for the words that are tapped.
 */
definePageMeta({ layout: 'reader', robots: false });

const { t, locale } = useI18n();
const { attribute, style } = useThemePreference();
const nuxtApp = useNuxtApp();
const router = useRouter();
const address = useRuntimeConfig().public.readerApp;

const place = ref<HTMLElement | null>(null);
/** What the reader shows now; null until it is there. */
const view = shallowRef<ReaderView | null>(null);
const failed = ref(false);

useSeoMeta({
  title: () => (view.value?.reading ? view.value.title : t('navbar.buttons.reader')),
  themeColor: () => view.value?.color,
});

/** An open book lights the whole page, so that what we show over it looks like it. Not over a theme of one's own. */
const theme = computed(() => {
  const paper = view.value?.color;
  if (!paper || style.value) return attribute.value;
  return isDarkColor(paper) ? 'dark' : 'light';
});
useHead({ htmlAttrs: { 'data-theme': () => theme.value } });

/** The card of the open book: each one gets its own. */
const book = shallowRef<{ id: number; tell: (message: DictionaryMessage) => void } | null>(null);
const wordCard = ref<InstanceType<typeof ReaderWordCard> | null>(null);
let books = 0;
const panel: OwnDictionary = (tell) => {
  const own = { id: ++books, tell };
  book.value = own;
  return {
    hear: (message) => wordCard.value?.hear(message),
    remove() {
      if (book.value === own) book.value = null;
    },
  };
};

const look = computed(() => ({
  language: locale.value,
  dark: theme.value === 'system' ? undefined : theme.value === 'dark',
}));

const navigate: ReaderAppOptions['navigate'] = (search, { replace, state }) =>
  // `force`, because it may be the same address: one more step, for Back to close what is over the page.
  router.push({ query: parseQuery(search), state: { fromShelf: state?.fromShelf ?? 0 }, replace, force: true });

let reader: ReaderApp | undefined;
async function start() {
  try {
    const app = (await import(/* @vite-ignore */ address)) as typeof import('nanahoshi-reader-app');
    // It may have been left meanwhile.
    if (!place.value) return;
    reader = app.mount(place.value, {
      ...look.value,
      // Its section in the settings of the reader is ours.
      dictionary: { name: 'Nadeshiko', icon: '/logo-38d6e06a.webp', panel },
      navigate,
      onView: (now) => {
        view.value = now;
      },
    });
  } catch (error) {
    failed.value = true;
    // After a deploy its files may be others: this loads the page again.
    await nuxtApp.callHook('app:chunkError', { error });
  }
}
watch(look, (now) => reader?.update(now));
onMounted(() => {
  // Our own player would come back with the next page.
  usePlayerStore().hidePlayer();
  void start();
});
onBeforeUnmount(() => reader?.unmount());
</script>

<template>
  <div :class="{ 'flex grow flex-col': !view?.reading }">
    <div v-if="!view" class="flex min-h-[60vh] grow items-center justify-center p-4">
      <div v-if="failed" role="alert" class="flex flex-col items-center gap-3 text-sm text-ink-muted">
        <p>{{ $t('errors.generic') }}</p>
        <button type="button" class="nd-btn" @click="reloadNuxtApp({ force: true })">{{ $t('searchErrors.retry') }}</button>
      </div>
      <div v-else role="status" class="text-ink-muted">
        <span class="nd-ring-spinner size-5" aria-hidden="true" />
        <span class="sr-only">{{ $t('common.loading') }}</span>
      </div>
    </div>
    <div ref="place" :class="{ 'flex grow flex-col': view && !view.reading }" />
    <ReaderWordCard v-if="book" :key="book.id" ref="wordCard" :tell="book.tell" />
  </div>
</template>

<style>
/* The reader keeps its own styles in boxes of its own, and takes only what is set here on them. It uses some of these
   names for other things, so ours are copied first. */
:root {
  --reader-background: var(--background);
  --reader-hover: var(--surface-hover);
}

[data-nanahoshi] {
  --app-font: system-ui;
  /* Its own margins at both sides are 2rem: its content is as wide as `.nd-page`. */
  --app-width: calc(min(var(--page-width), var(--page-max-width)) + 4rem);
  --radius: 0.25rem;
  --background: var(--reader-background);
  --foreground: var(--ink);
  --reading: var(--ink);
  --card: var(--surface);
  --card-border: var(--line);
  --card-foreground: var(--ink);
  --popover: var(--surface);
  --popover-foreground: var(--ink);
  --primary: var(--button-color-accent);
  /* The same one over a book, where the reader mixes it with the colours of its paper. */
  --app-primary: var(--button-color-accent);
  --primary-foreground: rgb(var(--on-accent));
  --secondary: var(--reader-hover);
  --secondary-foreground: var(--ink);
  --muted: var(--reader-hover);
  --muted-foreground: var(--ink-muted);
  --accent: var(--reader-hover);
  --accent-foreground: var(--ink);
  --border: var(--line);
  --input: var(--line);
  --ring: var(--ink-faint);
  --destructive: var(--danger);
  --surface-card: var(--surface);
  --surface-card-hover: var(--reader-hover);
}
</style>
