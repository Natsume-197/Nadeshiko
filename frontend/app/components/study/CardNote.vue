<script setup lang="ts">
import { linkParts } from '~/utils/textLinks';

/** What the reader noted about a word, or whoever made the deck it came in: by its name, or it would read as one more thing
 * that the word means. */
const props = defineProps<{ note: string }>();

const { t } = useI18n();
const parts = computed(() => linkParts(props.note));
</script>

<template>
  <div class="card-note">
    <p class="card-note__name">{{ t('study.edit.note') }}</p>
    <p class="card-note__text" data-testid="study-note"><template v-for="({ text, href }, i) in parts" :key="i"><a v-if="href" :href="href" target="_blank" rel="noopener noreferrer">{{ text }}</a><template v-else>{{ text }}</template></template></p>
  </div>
</template>

<style scoped>
.card-note {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--study-line);
}

.card-note__name {
  font-size: calc(12px * var(--card-text, 1));
  font-weight: 600;
  color: var(--ink-muted);
}

.card-note__text {
  margin-top: 2px;
  font-size: calc(15px * var(--card-text, 1));
  line-height: 1.5;
  color: var(--ink);
  overflow-wrap: anywhere;
  white-space: pre-line;
}

.card-note__text a {
  text-decoration: underline;
  text-underline-offset: 2px;
}
</style>
