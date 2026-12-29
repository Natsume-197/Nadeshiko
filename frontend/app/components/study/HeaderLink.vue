<script setup lang="ts">
import { mdiCardsOutline } from '@mdi/js';
import { isStudyPage } from '~/utils/studyDevice';

/** The way to the study area from any page, with how long today's cards take. */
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

const count = computed(() => waiting.value ? waiting.value.due + waiting.value.fresh : null);
const title = computed(() => {
  const label = t('navbar.buttons.study');
  if (count.value === null) return label;
  if (count.value === 0) return `${label} · ${t('study.today.allDone')}`;
  const minutes = waiting.value?.minutes;
  const time = minutes ? t('study.minutes', { count: formatNumber(minutes) }) : null;
  return [label, `${formatNumber(count.value)} ${t('study.today.toDo')}`, time].filter(Boolean).join(' · ');
});
</script>

<template>
  <NuxtLink
    :to="localePath('/study')"
    :aria-label="title"
    :title="title"
    prefetch-on="interaction"
    class="study-header text-white"
    :class="{ 'is-done': count === 0 }"
    data-testid="nav-study"
  >
    <UiBaseIcon class="study-header__icon" :path="mdiCardsOutline" size="18" w="w-[18px]" h="h-[18px]" />
    <span class="study-header__name">{{ t('navbar.buttons.study') }}</span>
    <span v-if="count" class="study-header__count">{{ count > 99 ? '99+' : formatNumber(count) }}</span>
  </NuxtLink>
</template>

<style scoped>
/* A link of the menu like the others beside it (white, 14px, semibold), only first, and with the count of what is
   left today when there is some. */
.study-header {
  display: inline-flex;
  align-items: center;
  align-self: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
  white-space: nowrap;
  transition: color 150ms;
}

.study-header:hover,
.study-header:focus-visible {
  color: rgb(255 255 255 / 0.8);
}

.study-header__count {
  min-width: 20px;
  padding-inline: 6px;
  border-radius: 999px;
  background: #ffd5df;
  color: #70213e;
  font-size: 11px;
  font-weight: 700;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.study-header__icon {
  display: none;
}

/* A phone has no room for the name: there it is a round icon button like the others of its header. */
@media (max-width: 640px) {
  .study-header {
    gap: 4px;
    height: 36px;
    padding-inline: 8px;
    border-radius: 8px;
  }
  .study-header:hover,
  .study-header:focus-visible {
    color: #fff;
    background: rgb(255 255 255 / 0.1);
  }
  .study-header__icon {
    display: inline-flex;
  }
  .study-header__name {
    display: none;
  }
}
</style>
