<script setup lang="ts">
import { mdiCardsOutline } from '@mdi/js';
import { isStudyPage } from '~/utils/studyDevice';

/** The way to the study area from any page, with how long today's cards take. Only for who studies. */
const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
const route = useRoute();
const { waiting, load } = useStudyWaiting();
const account = userStore();

onMounted(load);
watch(() => account.userId, () => load());
watch(
  () => route.path,
  // What was studied there does not wait anymore.
  (_, before) => load(isStudyPage(before)),
);

/** The start page says the same, larger. */
const isThere = computed(() => route.path.replace(/\/$/, '') === localePath('/study'));
const time = computed(() => {
  const { minutes } = waiting.value ?? {};
  return minutes ? t('study.minutes', { count: formatNumber(minutes) }) : null;
});
</script>

<template>
  <!-- It is on every page: the study page is not fetched until somebody goes for it. -->
  <NuxtLink v-if="waiting && !isThere" :to="localePath('/study')" prefetch-on="interaction" class="study-header bg-black/20 text-white hover:bg-black/30" data-testid="nav-study-waiting">
    <UiBaseIcon :path="mdiCardsOutline" size="18" />
    <span class="study-header__name">{{ t('study.title') }}</span>
    <span v-if="time" class="study-header__time">{{ time }}</span>
  </NuxtLink>
</template>

<style scoped>
.study-header {
  display: inline-flex;
  height: 36px;
  flex-shrink: 0;
  align-items: center;
  align-self: center;
  gap: 7px;
  padding-inline: 11px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.study-header__time {
  font-variant-numeric: tabular-nums;
}

/* Beside the bell of a phone there is room for one of the two, and beside the whole menu when it just fits. */
@media (max-width: 480px), (min-width: 1280px) and (max-width: 1400px) {
  .study-header:has(.study-header__time) .study-header__name {
    position: absolute;
    overflow: hidden;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
  }
}

@media (max-width: 350px) {
  .study-header {
    display: none;
  }
}
</style>
