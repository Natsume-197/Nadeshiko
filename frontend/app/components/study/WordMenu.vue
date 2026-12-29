<script setup lang="ts">
import {
  mdiCardTextOutline,
  mdiCardsOutline,
  mdiCheckCircle,
  mdiCloseCircleOutline,
  mdiEyeOff,
  mdiEyeOutline,
} from '@mdi/js';
import type { WordStateInfo } from '~/composables/useVocabulary';
import { type WordChoice, wordChoices } from '~/utils/wordMenu';

/** What the reader can say of a word and do about its card, the same wherever a word has a menu. */
const props = defineProps<{
  info: WordStateInfo | undefined;
  /** Over an open book, which stays where it is: the card opens in another tab. */
  newTab?: boolean;
}>();
defineEmits<{ choose: [choice: WordChoice]; leave: [] }>();

const { t } = useI18n();
const localePath = useLocalePath();

const ICONS: Record<WordChoice, string> = {
  know: mdiCheckCircle,
  dontKnow: mdiCloseCircleOutline,
  ignore: mdiEyeOff,
  dontIgnore: mdiEyeOutline,
  study: mdiCardsOutline,
  studyAgain: mdiCardsOutline,
  stop: mdiCardsOutline,
};
const groups = computed(() => {
  const { say, study } = wordChoices(props.info);
  return [say, study];
});
/** Its card, here or in a deck of their Anki. */
const card = computed(() => props.info?.card ?? props.info?.anki);
</script>

<template>
  <div role="menu" class="word-menu" data-testid="word-menu">
    <template v-for="(group, i) in groups" :key="i">
      <hr v-if="i > 0" class="nd-menu-divider" />
      <button
        v-for="choice in group"
        :key="choice"
        type="button"
        role="menuitem"
        class="word-menu__item"
        :data-testid="`word-menu-${choice}`"
        @click="$emit('choose', choice)"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" :class="`is-${choice}`"><path :d="ICONS[choice]" fill="currentColor" /></svg>
        <span>{{ t(`vocabulary.wordMenu.${choice}`) }}</span>
        <small v-if="choice === 'stop' && info?.deck">{{ info.deck }}</small>
      </button>
    </template>
    <NuxtLink
      v-if="card"
      :to="localePath({ path: '/study/cards', query: { card } })"
      :target="newTab ? '_blank' : undefined"
      role="menuitem"
      class="word-menu__item"
      data-testid="word-menu-card"
      @click="$emit('leave')"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="mdiCardTextOutline" fill="currentColor" /></svg>
      <span>{{ t('vocabulary.wordMenu.seeCard') }}</span>
      <small v-if="info?.anki && info.deck">{{ info.deck }}</small>
    </NuxtLink>
  </div>
</template>

<style scoped>
.word-menu {
  display: block;
}

.word-menu__item {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 10px;
  padding: 7px 10px;
  border-radius: 6px;
  color: var(--ink);
  font-size: 13px;
  font-weight: 400;
  text-align: start;
  white-space: nowrap;
  cursor: pointer;
}
.word-menu__item:hover,
.word-menu__item:focus-visible {
  background: var(--surface-lift);
}

.word-menu__item svg {
  width: 16px;
  height: 16px;
  flex: none;
  color: var(--ink-muted);
}
.word-menu__item svg.is-know {
  color: rgb(34 197 94);
}

.word-menu__item small {
  max-width: 120px;
  margin-inline-start: auto;
  overflow: hidden;
  color: var(--ink-faint);
  font-size: 12px;
  text-overflow: ellipsis;
}
</style>
