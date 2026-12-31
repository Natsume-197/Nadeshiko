<script setup lang="ts">
import type { ModelTitle } from '~/utils/saidWords';

defineProps<{ title: ModelTitle }>();

const isBroken = ref(false);
</script>

<template>
  <span class="flex shrink-0 items-center justify-center overflow-hidden rounded bg-surface-lift font-semibold text-ink-faint" aria-hidden="true">
    <img v-if="title.coverUrl && !isBroken" :src="title.coverUrl" alt="" loading="lazy" class="size-full object-cover" @error="isBroken = true" />
    <span v-else lang="ja">{{ title.japanese.slice(0, 1) }}</span>
  </span>
</template>
