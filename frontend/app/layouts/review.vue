<script setup lang="ts">
/** A page with nothing around it, for reviewing: no header, footer or floating buttons to press by mistake. */
const picking = useStudyPicking();
</script>

<template>
  <div class="review-layout min-h-dvh bg-background text-ink">
    <AuthModalLoginSignUp />
    <LazyStudySentencePicker v-if="picking" />
    <main id="nd-main">
      <slot />
    </main>
  </div>
</template>

<style>
/* What the site proposes in that corner waits outside: here it would cover the answers. */
body:has(.review-layout) .nd-toast-nudge {
  display: none;
}
</style>
