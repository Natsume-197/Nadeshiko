<script setup lang="ts">
import type { StudyImport } from '@brigadasos/nadeshiko-shared/studyImport';
import { deckName } from '~/utils/ankiDeck';
import { APP_NAMES } from '~/utils/studyImport/apps';

/** The reader's last imports. What one brought can still be taken back. */
const props = defineProps<{ imports: StudyImport[]; busy: boolean }>();
const emit = defineEmits<{ undo: [one: StudyImport] }>();

const { t } = useI18n();
const { formatDate, formatNumber } = useFormat();
const finished = computed(() => props.imports.filter(({ status }) => status === 'done' || status === 'undone'));
/** Where it came from. A deck of their Anki that stays only here comes from it too. */
const nameOf = ({ source, kept }: StudyImport) => (kept === null ? APP_NAMES[source] : `${APP_NAMES[source]} · ${deckName(kept)}`);
/** The first thing it brought, by what matters most. */
const about = ({ createdAt, found }: StudyImport) => {
  const { words = 0, back = 0, vocabulary = 0, reviews = 0, texts = 0, pictures = 0, sounds = 0 } = found ?? {};
  const brought: Array<[text: string, count: number]> = [
    ['study.words', words + back + vocabulary],
    ['study.import.found.newReviews', reviews],
    ['study.import.found.newTexts', texts],
    ['study.import.media.pictures', pictures],
    ['study.import.media.sounds', sounds],
  ];
  const [text, count] = brought.find(([, n]) => n > 0) ?? ['study.words', 0];
  return `${formatDate(createdAt)} · ${t(text, { count: formatNumber(count) }, count)}`;
};
</script>

<template>
  <StudyGroup v-if="finished.length > 0" page :title="t('study.import.recent.title')" class="import-recent" data-testid="study-import-recent">
    <StudyLine v-for="one in finished" :key="one.id" :name="nameOf(one)" :about="about(one)">
      <button v-if="one.status === 'done'" type="button" class="nd-btn nd-study-btn" :disabled="busy" @click="emit('undo', one)">
        {{ t('study.review.undo') }}
        <span class="sr-only">{{ nameOf(one) }}, {{ about(one) }}</span>
      </button>
      <span v-else>{{ t('study.cards.undone') }}</span>
    </StudyLine>
  </StudyGroup>
</template>

<style scoped>
.import-recent {
  margin-top: 20px;
}

.import-recent button {
  height: 36px;
  flex-shrink: 0;
  padding-inline: 16px;
  border-radius: 8px;
  font-size: 14px;
}

.import-recent span {
  font-size: 14px;
  color: var(--ink-muted);
}

@media (max-width: 640px) {
  .import-recent {
    margin-top: 26px;
  }
}
</style>
