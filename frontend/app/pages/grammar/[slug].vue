<script setup lang="ts">
import { GRAMMAR_LEVEL_PARAM, type GrammarLevel } from '~/utils/grammar';

/**
 * `/grammar/<x>`: a level (`/grammar/n4`) or a lesson by its Japanese name (`/grammar/です`). Both share the segment;
 * no lesson name looks like a level (`shared/utils/grammarName.test.ts`). `/grammar/n5` is `/grammar`, redirected by
 * `server/middleware/learn-redirect.ts`.
 */
const route = useRoute();
const localePath = useLocalePath();
const param = computed(() => String(route.params.slug ?? ''));
if (param.value === 'n5') await navigateTo(localePath('/grammar'), { redirectCode: 301, replace: true });
const level = computed(() =>
  GRAMMAR_LEVEL_PARAM.test(param.value) ? (param.value.toUpperCase() as GrammarLevel) : null,
);
</script>

<template>
  <GrammarLevelPage v-if="level" :key="level" :level="level" />
  <GrammarLessonPage v-else :key="param" :name="param" />
</template>
