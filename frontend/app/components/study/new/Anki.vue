<script setup lang="ts">
import { mdiBookOpenPageVariantOutline, mdiCheck, mdiSync, mdiTrayArrowDown, mdiTrayArrowUp } from '@mdi/js';
import type { VocabularyOverview } from '~/composables/useVocabulary';

const emit = defineEmits<{ words: []; sync: []; file: []; downloaded: [] }>();
const { t } = useI18n();
const { isSynced } = useAnkiDoor();
const { overview } = useVocabulary();
const addon = useAnkiAddon();
const profile = shallowRef(overview.value);
const hasWords = computed(() => Boolean(profile.value?.ankiConfig?.decks_query && addon.isLinked.value && addon.options.value.words));

onMounted(async () => {
  void addon.ensure();
  // Opening the chooser should not trigger the vocabulary page's automatic Anki refresh.
  if (!profile.value) profile.value = await $fetch<VocabularyOverview>('/v1/user/vocabulary').catch(() => null);
});
</script>

<template>
  <div>
    <StudyNewWay
      v-if="profile?.enabled !== false"
      :name="t('study.new.anki.words')"
      :about="t('study.new.anki.wordsAbout')"
      :icon="mdiBookOpenPageVariantOutline"
      chevron
      tone="green"
      data-testid="study-way-words"
      @click="emit('words')"
    >
      <span v-if="hasWords" class="anki-enabled" data-testid="study-words-enabled">
        <UiBaseIcon :path="mdiCheck" :size="14" />{{ t('study.new.anki.active') }}
      </span>
    </StudyNewWay>
    <StudyNewWay v-if="isSynced" :name="t('study.new.anki.sync')" :about="t('study.new.anki.syncAbout')" :icon="mdiSync" chevron tone="blue" data-testid="study-way-sync" @click="emit('sync')" />
    <StudyNewWay :name="t('study.new.anki.file')" :about="t('study.new.anki.fileAbout')" :icon="mdiTrayArrowUp" chevron tone="yellow" data-testid="study-way-file" @click="emit('file')" />
    <StudyNewWay
      :name="t('study.new.anki.downloaded')"
      :about="t('study.new.anki.downloadedAbout')"
      :icon="mdiTrayArrowDown"
      chevron
      tone="red"
      data-testid="study-way-downloaded"
      @click="emit('downloaded')"
    />
  </div>
</template>

<style scoped>
.anki-enabled {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding-inline: 8px;
  border-radius: 99px;
  background: color-mix(in srgb, var(--study-due) 12%, transparent);
  color: var(--study-due);
  font-size: 12px;
  line-height: 20px;
}
</style>
