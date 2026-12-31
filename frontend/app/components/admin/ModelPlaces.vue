<script setup lang="ts" generic="T extends Pick<SaidWordChange, 'surface' | 'sentences'>">
import { type SaidWordChange, saidWordCard } from '~/utils/saidWords';
import type { FoundWord } from '~/utils/studyCards';

/** The words of a title of which an admin has to say what is said there: each one with its sentences, what is thought of it
 * (`words`), the answers to give (`answers`), and any other word. */
defineProps<{ places: T[]; idOf: (place: T) => string }>();
const emit = defineEmits<{ choose: [place: T, wordId: number] }>();
defineSlots<{ words(given: { place: T }): unknown; answers(given: { place: T }): unknown }>();

const { t } = useI18n();

/** So many sentences are enough to judge most of them. */
const FEW = 3;

const picking = shallowRef<T | null>(null);
const picked = computed(() => saidWordCard(picking.value));
const pick = async ({ wordId }: FoundWord) => {
  if (picking.value) emit('choose', picking.value, wordId);
};
</script>

<template>
  <ul class="nd-admin-table-wrap" data-testid="model-places">
    <li v-for="place in places" :key="idOf(place)" class="place" :data-testid="`model-place-${place.surface}`">
      <StudyCardsSaidSentences :change="place" :few="FEW" />
      <div class="place__side">
        <div class="place__words"><slot name="words" :place="place" /></div>
        <div class="place__do">
          <slot name="answers" :place="place" />
          <button type="button" class="nd-btn-ghost nd-btn-sm" data-testid="model-other" @click="picking = place">{{ t('adminWords.other') }}</button>
        </div>
      </div>
    </li>
  </ul>
  <StudyCardsWordPicker :open="picking !== null" :card="picked" :about="t('study.cards.changed.about')" :move="pick" @close="picking = null" />
</template>

<style scoped>
.place {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
  align-items: center;
  gap: 14px 48px;
  padding: 18px 20px;
}

.place + .place {
  border-top: 1px solid var(--line);
}

.place__side,
.place__words {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.place__side {
  gap: 14px;
}

.place__words {
  gap: 4px;
}

.place__do {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

@media (max-width: 860px) {
  .place {
    grid-template-columns: minmax(0, 1fr);
    padding: 14px 16px 18px;
  }
}
</style>
