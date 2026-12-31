<script setup lang="ts">
/** The end of the logo of who has Plus, «Nadeshiko+». Drawn, so that it is the same with any font of the system. */
</script>

<template>
  <svg class="plus-sign" data-testid="logo-plus" viewBox="0 0 11 11" fill="currentColor" role="img" aria-label="Plus">
    <path d="M4 0h3v4h4v3H7v4H4V7H0V4h4z" />
  </svg>
</template>

<style scoped>
/* 11 pixels with arms of 3, and half a pixel down: whole pixels on any screen, or its edges come out blurred. */
.plus-sign {
  position: relative;
  top: 0.5px;
  flex: none;
  width: 0.6875rem;
  height: 0.6875rem;
  margin-left: 0.25rem;
}
</style>
