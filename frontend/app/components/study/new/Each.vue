<script setup lang="ts">
import { mdiClose, mdiTune } from '@mdi/js';
import type { DraftSource } from '~/composables/useDeckDraft';
import type { NewWordOrder } from '~/composables/useSourceChoices';
import type { SourceCounts } from '~/composables/useSourceCount';
import { partTexts } from '~/utils/studyDecks';

/** The sources that are chosen, each with what is learned from it, in the order that they come. */
const props = defineProps<{
  sources: readonly DraftSource[];
  counted: SourceCounts | null;
  /** The deck is new, and how they come is still to be said. */
  isNew: boolean;
}>();
const order = defineModel<NewWordOrder>('order', { required: true });
const emit = defineEmits<{ open: [key: string]; remove: [key: string]; move: [from: number, to: number] }>();

const { t } = useI18n();
const { formatNumber } = useFormat();
const { sourceName } = useStudySourceName();
const { orders } = useSourceChoices();

const rows = computed(() =>
  props.sources.map(({ key, source, options }) => {
    const count = props.counted?.of.get(key);
    const about: string[] = [];
    if (options.byEpisode && count?.episodes) about.push(t(partTexts(source.media).one, { number: count.episodes.now }));
    if (count?.waiting) about.push(t('study.source.preparing'));
    else if (count && count.total === 0) about.push(t('study.source.noWords'));
    else if (count) {
      const [some, all] = [formatNumber(count.total), formatNumber(count.all)];
      about.push(
        count.total < count.all
          ? t('study.source.wordsOf', { count: some, all }, count.all)
          : t('study.words', { count: some }, count.total),
      );
      if (count.left < count.total) about.push(t('study.source.toLearn', { count: formatNumber(count.left) }, count.left));
    }
    return { key, source, name: sourceName(source), about };
  }),
);
const isInOrder = computed(() => order.value === 'list' && props.sources.length > 1);
const list = useTemplateRef<HTMLElement>('list');
const { keys } = useDragOrder(list, { isOn: () => isInOrder.value, move: (from, to) => emit('move', from, to) });
</script>

<template>
  <div class="each">
    <ul ref="list" class="each__all" data-testid="study-new-each">
      <li v-for="({ key, source, name, about }, i) in rows" :key="key" class="each__one" :data-drag="isInOrder ? '' : undefined">
        <button
          type="button"
          class="each__open"
          data-keys
          :aria-description="isInOrder ? t('study.source.move', { name, number: i + 1, count: rows.length }) : undefined"
          :aria-keyshortcuts="isInOrder ? 'ArrowUp ArrowDown' : undefined"
          :data-testid="`study-each-${i}`"
          v-bind="keys"
          @click="emit('open', key)"
        >
          <StudySourceCover :source="source" class="each__cover" />
          <span class="each__name"><b>{{ name }}</b><small><span v-for="line in about" :key="line">{{ line }}</span></small></span>
          <UiBaseIcon :path="mdiTune" w="w-5" h="h-5" :size="20" class="each__tune" />
        </button>
        <button type="button" class="nd-study-icon each__remove" :aria-label="t('study.new.remove', { name })" :title="t('study.new.remove', { name })" @click="emit('remove', key)">
          <UiBaseIcon :path="mdiClose" w="w-5" h="h-5" :size="20" />
        </button>
      </li>
    </ul>
    <div v-if="isNew && rows.length > 1" class="each__order">
      <span>{{ t('study.order.label') }}</span>
      <StudySelect v-model="order" :options="orders" :name="t('study.order.label')" test-id="study-new-order" />
    </div>
  </div>
</template>

<style scoped>
.each__all {
  display: grid;
  gap: 8px;
}

.each__one {
  position: relative;
  display: flex;
  align-items: center;
  padding-inline-end: 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--study-panel);
}

.each__one:hover {
  background: color-mix(in srgb, var(--ink) 5%, var(--study-panel));
}

.each__one[data-dragged] {
  z-index: 1;
  box-shadow: 0 6px 20px rgb(0 0 0 / 0.35);
}

.each__all[data-dragging] > :not([data-dragged]) {
  transition: transform 150ms ease;
}

.each__one[data-dragged],
.each__one[data-dragged] button {
  cursor: grabbing;
}

.each__open {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 14px;
  padding: 10px 12px;
  text-align: start;
}

/* Anywhere in the row. */
.each__open::after {
  position: absolute;
  inset: 0;
  content: '';
}

.each__cover {
  width: 44px;
}

.each__name {
  min-width: 0;
  flex: 1;
}

.each__name b {
  display: block;
  font-size: 15px;
  font-weight: 600;
  line-height: 22px;
  overflow-wrap: anywhere;
}

.each__name small {
  display: flex;
  flex-wrap: wrap;
  gap: 0 14px;
  font-size: 13px;
  line-height: 20px;
  color: var(--ink-muted);
}

.each__tune {
  flex-shrink: 0;
  color: var(--ink-muted);
}

.each__one:hover .each__tune {
  color: var(--ink);
}

.each__remove {
  z-index: 1;
}

.each__order {
  display: flex;
  min-height: 56px;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: 12px;
  font-size: 15px;
  font-weight: 600;
}

@media (max-width: 640px) {
  .each__one {
    padding-inline-end: 6px;
    border-color: transparent;
    border-radius: 16px;
    -webkit-touch-callout: none;
    user-select: none;
  }

  .each__cover {
    width: 48px;
  }

  .each__order {
    padding-inline: 16px;
    border-radius: 16px;
    background: var(--study-panel);
    font-weight: 500;
  }
}
</style>
