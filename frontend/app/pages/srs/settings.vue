<script setup lang="ts">
import { provideOwnWays } from '~/composables/useOwnWays';
import { isOwnWay, usualOf } from '~/utils/studyOption';
import { isSettingPart, type SettingPart } from '~/utils/studySettingParts';

definePageMeta({
  robots: false,
  middleware: ['study-reader', 'locale-preference'],
});

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const study = useStudy();
const { settings, summary, failed } = study;
const { decks } = useStudyDecks(summary);
/** Of the page, for a file to go on being made whatever they look at in it. */
const files = useStudyExport();
const memory = useStudyMemory(study);

useSeoMeta({ title: () => `${t('study.settings.title')} · ${t('study.title')}` });

const windows = useTemplateRef<InstanceType<typeof import('~/components/study/settings/Windows.vue').default>>('windows');
const open = (part: SettingPart | number) => windows.value?.go(part);
provideOwnWays({
  decksWith: (key) => {
    if (!settings.value) return [];
    const usual = usualOf(settings.value);
    return decks.value.filter((deck) => isOwnWay(deck.settings, usual, key));
  },
  open: ({ id }) => open(id),
});

onMounted(() => {
  if (!settings.value || !summary.value) void study.load();
});
/** The address opens one of the windows, once, as soon as they are there. */
watch([() => route.hash, windows], ([hash]) => {
  const part = hash.slice(1);
  if (!isSettingPart(part) || !windows.value) return;
  open(part);
  void router.replace({ path: route.path, query: route.query });
});
useLeaveOnSignOut();
</script>

<template>
  <StudyArea :page="t('study.settings.title')">
    <div v-if="!settings && failed" class="study-settings__wait">
      <button type="button" class="nd-btn nd-study-btn" @click="study.load()">{{ t('study.review.retry') }}</button>
    </div>
    <StudySettingsSkeleton v-else-if="!settings" />
    <template v-else>
      <StudySettingsGroups :settings="settings" :decks="decks" :files="files" :memory="memory" :pace="summary?.pace" @save="study.saveSettings" @open="open" />
      <StudySettingsWindows ref="windows" :study="study" :settings="settings" :decks="decks" :cards="summary?.cards ?? 0" :studied="summary !== null && summary.since !== null" :files="files" />
    </template>
  </StudyArea>
</template>

<style scoped>
.study-settings__wait {
  display: grid;
  place-items: center;
  padding: 80px 0;
}
</style>
