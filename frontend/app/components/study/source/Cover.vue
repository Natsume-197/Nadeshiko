<script setup lang="ts">
import { mdiFolderMultipleOutline, mdiFormatListBulletedSquare, mdiNumeric, mdiTextBoxOutline, mdiVolumeHigh } from '@mdi/js';
import type { SourceName } from '@brigadasos/nadeshiko-shared/studyApi';
import { listMark } from '~/utils/studyDecks';

/** What a source looks like: the cover of a show, or the mark of a list, a text or a collection. */
const props = defineProps<{ source: SourceName }>();

const ICONS: Record<string, string> = { onomatopoeia: mdiVolumeHigh, counters: mdiNumeric };
const mark = computed(() => (props.source.list ? listMark(props.source.list) : ''));
const icon = computed(() => {
  const { list, collection } = props.source;
  if (list) return ICONS[list] ?? mdiFormatListBulletedSquare;
  return collection ? mdiFolderMultipleOutline : mdiTextBoxOutline;
});
</script>

<template>
  <span class="cover" aria-hidden="true">
    <img v-if="source.media" :src="source.media.coverUrl" alt="" loading="lazy" draggable="false" />
    <b v-else-if="source.kanji?.unit === 'kana'" lang="ja">{{ /[ァ-ヺ]/.test(source.kanji.characters) ? 'ア' : 'あ' }}</b>
    <b v-else-if="source.kanji" lang="ja">漢</b>
    <b v-else-if="mark">{{ mark }}</b>
    <UiBaseIcon v-else :path="icon" w="w-5" h="h-5" :size="20" />
  </span>
</template>

<style scoped>
.cover {
  display: grid;
  width: 52px;
  aspect-ratio: 2 / 3;
  flex-shrink: 0;
  place-items: center;
  overflow: hidden;
  border-radius: 4px;
  background: var(--study-track);
  color: var(--ink-muted);
}

.cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.cover b {
  font-size: 12px;
  font-weight: 600;
}
</style>
