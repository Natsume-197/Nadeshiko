<script setup lang="ts">
import { mdiChevronLeft, mdiChevronRight } from '@mdi/js';

/** Which cards of the list are on screen, and the way to the others. */
const props = defineProps<{ range: string; page: number; pages: number }>();
const emit = defineEmits<{ go: [page: number] }>();
const { t } = useI18n();
</script>

<template>
  <footer class="cards-foot">
    <p data-testid="study-cards-range">{{ props.range }}</p>
    <div v-if="props.pages > 1" class="cards-foot__pages">
      <button type="button" class="nd-study-icon" :disabled="props.page <= 1" :aria-label="t('common.previousPage')" :title="t('common.previousPage')" data-testid="study-cards-previous" @click="emit('go', props.page - 1)">
        <UiBaseIcon :path="mdiChevronLeft" w="w-5" h="h-5" :size="22" />
      </button>
      <button type="button" class="nd-study-icon" :disabled="props.page >= props.pages" :aria-label="t('common.nextPage')" :title="t('common.nextPage')" data-testid="study-cards-next" @click="emit('go', props.page + 1)">
        <UiBaseIcon :path="mdiChevronRight" w="w-5" h="h-5" :size="22" />
      </button>
    </div>
  </footer>
</template>

<style scoped>
.cards-foot {
  position: sticky;
  z-index: 2;
  bottom: 0;
  display: flex;
  min-height: 52px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 12px 0 20px;
  border-top: 1px solid var(--study-line);
  background: var(--study-panel);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
}

.cards-foot__pages {
  display: flex;
  gap: 4px;
}

/* The button to write to us is over that corner there. */
@media (min-width: 640px) and (max-width: 1060px) {
  .cards-foot {
    justify-content: flex-start;
  }
}

@media (max-width: 640px) {
  .cards-foot {
    min-height: 56px;
    padding: 0 8px 0 16px;
  }

  .cards-foot .nd-study-icon {
    width: 44px;
    height: 44px;
  }
}
</style>
