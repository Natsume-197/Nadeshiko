<script setup lang="ts">
import { KANJI_INDEX_GROUPINGS, type KanjiIndexGrouping } from '~/utils/routes';

/** `/kanji/grade/g3`: one group of the kanji index. `/kanji/jlpt/n5` is `/kanji`, redirected by `server/middleware/learn-redirect.ts`. */
const route = useRoute();
const by = computed(() => String(route.params.by ?? ''));
const group = computed(() => String(route.params.group ?? ''));
if (!(KANJI_INDEX_GROUPINGS as string[]).includes(by.value)) {
  throw createError({ statusCode: 404, statusMessage: 'Kanji group not found' });
}
</script>

<template>
  <KanjiIndexPage :key="`${by}-${group}`" :by="by as KanjiIndexGrouping" :group="group" />
</template>
