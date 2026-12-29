<script setup lang="ts">
import {
  mdiFormatListBulletedSquare,
  mdiIdeogramCjk,
  mdiMovieOpen,
  mdiPlusBox,
  mdiStar,
  mdiSyllabaryHiragana,
  mdiTextBox,
} from '@mdi/js';
import type { DeckWay } from '~/composables/useNewDeck';

/** What a deck can be made of, by what is learned from it. A deck that is there already gets sources only. */
const props = defineProps<{ onlySources?: boolean }>();
const emit = defineEmits<{ choose: [way: DeckWay] }>();

const { t } = useI18n();
const id = useId();
const GROUPS = [
  {
    name: 'words',
    ways: [
      { way: 'show', icon: mdiMovieOpen, tone: 'red' },
      { way: 'list', icon: mdiFormatListBulletedSquare, tone: 'green' },
      { way: 'text', icon: mdiTextBox, tone: 'yellow' },
    ],
  },
  {
    name: 'characters',
    ways: [
      { way: 'kana', icon: mdiSyllabaryHiragana, tone: 'green' },
      { way: 'kanji', icon: mdiIdeogramCjk, tone: 'blue' },
    ],
  },
  // They are decks, and nothing to learn from.
  {
    name: 'other',
    ways: [
      { way: 'anki', icon: mdiStar, tone: 'blue' },
      { way: 'empty', icon: mdiPlusBox, tone: 'plain' },
    ],
  },
] as const;
const groups = computed(() => (props.onlySources ? GROUPS.filter(({ name }) => name !== 'other') : GROUPS));
</script>

<template>
  <div class="ways">
    <section v-for="{ name, ways } in groups" :key="name" :aria-labelledby="`${id}-${name}`" :data-testid="`study-ways-${name}`">
      <h3 :id="`${id}-${name}`">{{ t(`study.new.wayGroups.${name}`) }}</h3>
      <ul :style="{ '--beside': ways.length }">
        <li v-for="{ way, icon, tone } in ways" :key="way">
          <StudyNewWay
            :name="t(`study.new.ways.${way}`)"
            :about="t(`study.new.ways.${way}About`)"
            :icon="icon"
            :tone="tone"
            :tile="ways.length > 2"
            :data-testid="`study-way-${way}`"
            @click="emit('choose', way)"
          />
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.ways {
  display: grid;
  gap: 24px;
}

.ways h3 {
  margin-bottom: 8px;
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
  color: var(--ink-muted);
}

.ways ul {
  display: grid;
  grid-template-columns: repeat(var(--beside), minmax(0, 1fr));
  gap: 12px;
}

/* As tall as the ones beside it, whichever has more to say. */
.ways li > :deep(.way) {
  height: 100%;
}

/* One under another there, in a box for each group. */
@media (max-width: 640px) {
  .ways {
    gap: 20px;
  }

  .ways h3 {
    padding-inline: 4px;
    font-size: 15px;
  }

  .ways ul {
    overflow: hidden;
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
    border-radius: 16px;
    background: var(--study-panel);
  }

  .ways li + li {
    border-top: 1px solid var(--study-line);
  }

  .ways li > :deep(.way) {
    min-height: 64px;
    padding-block: 10px;
    border: 0;
    border-radius: 0;
    background: none;
  }

  .ways li > :deep(.way:focus-visible) {
    outline-offset: -2px;
  }
}
</style>
