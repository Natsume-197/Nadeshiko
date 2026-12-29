<script setup lang="ts">
import {
  mdiFormatListBulletedSquare,
  mdiMovieOpen,
  mdiPencilOutline,
  mdiPlusBox,
  mdiStar,
  mdiSyllabaryHiragana,
  mdiTextBox,
} from '@mdi/js';
import { DECK_WAYS, type DeckWay } from '~/composables/useNewDeck';

/** What a deck can be made of. A deck that is there already gets sources only. */
const props = defineProps<{ onlySources?: boolean }>();
const emit = defineEmits<{ choose: [way: DeckWay] }>();

const { t } = useI18n();
const LOOKS = {
  show: { icon: mdiMovieOpen, tone: 'red' },
  list: { icon: mdiFormatListBulletedSquare, tone: 'green' },
  text: { icon: mdiTextBox, tone: 'yellow' },
  kana: { icon: mdiSyllabaryHiragana, tone: 'green' },
  kanji: { icon: mdiPencilOutline, tone: 'blue' },
  anki: { icon: mdiStar, tone: 'blue' },
  empty: { icon: mdiPlusBox, tone: 'plain' },
} as const;
const ways = computed(() => (props.onlySources ? DECK_WAYS.filter((way) => way !== 'empty' && way !== 'anki') : DECK_WAYS));
</script>

<template>
  <ul class="ways">
    <li v-for="way in ways" :key="way">
      <StudyNewWay v-bind="LOOKS[way]" :name="t(`study.new.ways.${way}`)" :about="t(`study.new.ways.${way}About`)" :data-testid="`study-way-${way}`" @click="emit('choose', way)" />
    </li>
  </ul>
</template>

<style scoped>
.ways {
  display: grid;
  gap: 12px;
}

@media (max-width: 640px) {
  .ways {
    gap: 10px;
  }
}
</style>
