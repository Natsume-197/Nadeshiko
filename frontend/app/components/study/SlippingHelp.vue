<script setup lang="ts">
import { mdiClose, mdiMovieOpenCheckOutline, mdiNoteEditOutline, mdiPause } from '@mdi/js';
import { authIntentStorage } from '~/utils/authAnalytics';
import { hasVisitedCardHealth } from '~/utils/featureNudges';
import { isOfNoWord, type StudyCard } from '~/utils/study';

/** What could help with a word that is forgotten again and again, under its answer. The session goes on without it. One
 * that looks as it did in Anki has no place for a scene of ours or a note. */
const props = defineProps<{ card: StudyCard; busy: boolean }>();
const emit = defineEmits<{ scene: []; note: []; pause: []; dismiss: [] }>();

const { t } = useI18n();
const localePath = useLocalePath();
const title = computed(() => t(isOfNoWord(props.card) ? 'study.cards.mark.slipping' : 'study.slipping.title'));
/** Card Health does this for Anki. Only for whoever uses it: the site introduces it elsewhere. */
const hasCardHealth = hasVisitedCardHealth(authIntentStorage());
</script>

<template>
  <section class="slipping" :aria-label="title" data-testid="study-slipping">
    <p class="slipping__title">{{ title }}</p>
    <button type="button" class="slipping__close" :aria-label="t('study.close')" data-testid="study-slipping-close" @click="emit('dismiss')">
      <UiBaseIcon :path="mdiClose" w="w-5" h="h-5" size="20" />
    </button>
    <div class="slipping__ways">
      <button v-if="!card.drawn && (card.scene || card.own)" type="button" class="nd-btn" data-testid="study-slipping-scene" @click="emit('scene')">
        <UiBaseIcon :path="mdiMovieOpenCheckOutline" w="w-5" h="h-5" size="18" />
        {{ t('study.slipping.scene') }}
      </button>
      <button v-if="!card.drawn" type="button" class="nd-btn" data-testid="study-slipping-note" @click="emit('note')">
        <UiBaseIcon :path="mdiNoteEditOutline" w="w-5" h="h-5" size="18" />
        {{ t('study.slipping.note') }}
      </button>
      <button type="button" class="nd-btn" :disabled="busy" data-testid="study-slipping-pause" @click="emit('pause')">
        <UiBaseIcon :path="mdiPause" w="w-5" h="h-5" size="18" />
        {{ t(isOfNoWord(card) ? 'study.source.pause' : 'study.review.suspend') }}
      </button>
      <NuxtLink v-if="hasCardHealth" :to="localePath('/tools/card-health')" target="_blank" class="slipping__link" data-testid="study-slipping-anki">
        {{ t('navbar.descriptions.cardHealth') }}
      </NuxtLink>
    </div>
  </section>
</template>

<style scoped>
.slipping {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  margin-top: 12px;
  padding: 2px 2px 12px 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
}

.slipping__title {
  font-size: 14px;
  font-weight: 600;
}

.slipping__close {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 8px;
  color: var(--ink-muted);
}

.slipping__close:hover {
  background: var(--surface-hover);
  color: var(--ink);
}

.slipping__ways {
  display: flex;
  flex-wrap: wrap;
  grid-column: 1 / -1;
  align-items: center;
  gap: 8px;
  padding-inline-end: 12px;
}

.slipping__ways .nd-btn {
  height: 44px;
  padding-inline: 12px;
  color: var(--ink);
}

.slipping__link {
  display: inline-flex;
  min-height: 44px;
  align-items: center;
  padding-inline: 6px;
  color: var(--ink-muted);
  font-size: 14px;
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
