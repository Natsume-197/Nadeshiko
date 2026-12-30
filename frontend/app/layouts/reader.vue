<script setup lang="ts">
/** The site around the book reader: the whole of it over the shelf, and nothing at all over an open book. */
const route = useRoute();
const isReading = computed(() => Boolean(route.query.book));
const isChoosingTheme = useThemeWindow();
</script>

<template>
  <div class="reader-layout" :class="isReading ? 'is-reading' : 'flex min-h-screen flex-col overflow-x-clip bg-background'">
    <AuthModalLoginSignUp />
    <div v-show="!isReading" class="contents">
      <a href="#nd-main" class="nd-skip-link">{{ $t('common.skipToContent') }}</a>
      <LayoutImpersonationBanner />
      <LayoutTierPreviewBanner />
      <LayoutHeader />
      <CommonFabDock />
      <CommonFeedbackWidget />
    </div>
    <!-- An open book has themes of its own. -->
    <LazyUserThemeWindow v-if="isChoosingTheme && !isReading" />
    <!-- Not a <main>: the reader brings its own. -->
    <div id="nd-main" tabindex="-1" :class="{ 'flex grow flex-col': !isReading }">
      <slot />
    </div>
    <div v-show="!isReading" class="contents">
      <LayoutFooter />
    </div>
  </div>
</template>

<style>
/* Room for a scrollbar would be a stripe beside the page of the book. */
html:has(.reader-layout.is-reading) {
  scrollbar-gutter: auto;
}

body:has(.reader-layout.is-reading) .nd-toast-nudge {
  display: none;
}
</style>
