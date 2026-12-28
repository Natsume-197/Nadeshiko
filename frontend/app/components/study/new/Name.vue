<script setup lang="ts">
import { mdiPencilOutline } from '@mdi/js';
import { DECK_NAME_LENGTH } from '@brigadasos/nadeshiko-shared/studyApi';
import { START_LEVELS, type StartLevel } from '~/utils/studyStart';

/** What the deck is called. With `decks`, the words can go to one of those instead. */
const props = defineProps<{
  decks?: ReadonlyArray<{ id: number; name: string }>;
  /** It has nothing to learn from yet. */
  isEmpty: boolean;
  /** They have never said what they know. */
  asksLevel: boolean;
}>();
const name = defineModel<string>('name', { required: true });
/** The deck that they go to. Null for a new one. */
const into = defineModel<number | null>('into', { required: true });
const level = defineModel<StartLevel | 'none'>('level', { required: true });
const emit = defineEmits<{ done: [] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();

const levels = computed(() => [
  { value: 'none' as const, label: t('study.new.level.none') },
  ...START_LEVELS.map(({ id, rank, name: label }) => ({
    value: id,
    label,
    about: t('study.new.level.about', { count: formatNumber(rank) }, rank),
  })),
]);
const hasDecks = computed(() => (props.decks?.length ?? 0) > 0);
</script>

<template>
  <form id="nd-study-new-name" class="new-name" @submit.prevent="emit('done')">
    <div v-if="hasDecks" role="radiogroup" :aria-label="t('study.new.where')" class="new-name__decks">
      <StudyRadio v-for="deck in decks" :key="deck.id" group="nd-study-new-into" :title="deck.name" :chosen="into === deck.id" :data-testid="`study-new-into-${deck.id}`" @choose="into = deck.id" />
      <StudyRadio group="nd-study-new-into" :title="t('study.decks.new')" :chosen="into === null" data-testid="study-new-into-new" @choose="into = null" />
    </div>
    <label v-if="into === null" class="new-name__name">
      <span v-if="hasDecks">{{ t('study.decks.name') }}</span>
      <input v-model="name" class="nd-input" :aria-label="t('study.decks.name')" :placeholder="t('study.decks.name')" :maxlength="DECK_NAME_LENGTH" autocomplete="off" :data-autofocus="hasDecks ? undefined : ''" data-testid="study-new-name" />
      <UiBaseIcon :path="mdiPencilOutline" w="w-[18px]" h="h-[18px]" :size="18" class="new-name__pencil" />
    </label>
    <p v-if="isEmpty" class="new-name__hint">{{ t('study.new.emptyHint') }}</p>
    <div v-if="asksLevel" class="new-name__level">
      <span>{{ t('study.new.level.label') }}</span>
      <StudySelect v-model="level" :options="levels" :name="t('study.new.level.label')" test-id="study-new-level" />
    </div>
  </form>
</template>

<style scoped>
.new-name {
  display: grid;
  gap: 14px;
}

.new-name__decks {
  display: grid;
  gap: 8px;
}

.new-name__name {
  position: relative;
}

.new-name__name > span:first-child {
  display: block;
  margin-bottom: 8px;
  font-size: 13px;
  color: var(--ink-muted);
}

.new-name__name input {
  height: 44px;
  padding-inline-end: 40px;
  font-size: 15px;
}

.new-name__pencil {
  position: absolute;
  inset-inline-end: 13px;
  bottom: 13px;
  color: var(--ink-faint);
  pointer-events: none;
}

.new-name__hint {
  font-size: 14px;
  color: var(--ink-muted);
}

.new-name__level {
  display: flex;
  min-height: 44px;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  font-size: 15px;
  font-weight: 600;
}

@media (max-width: 640px) {
  .new-name__name input {
    height: 50px;
    border-color: transparent;
    border-radius: 12px;
    background: var(--study-panel);
    font-size: 16px;
  }

  .new-name__pencil {
    bottom: 16px;
  }

  .new-name__level {
    min-height: 58px;
    padding-inline: 16px;
    border-radius: 16px;
    background: var(--study-panel);
    font-weight: 500;
  }
}
</style>
