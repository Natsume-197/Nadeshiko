<script setup lang="ts">
import { mdiCardsOutline } from '@mdi/js';

/** The way to the study area in the header, with how long today's cards take. On a small screen it is a button with an
 * icon, like the bell beside it. */
withDefaults(defineProps<{ variant?: 'desktop' | 'mobile' }>(), { variant: 'desktop' });

const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
const route = useRoute();
const { waiting, prepare, load } = useStudyWaiting();
const account = userStore();

onServerPrefetch(prepare);
onMounted(load);
watch([() => account.userId, () => route.path], load);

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
    :class="{ 'is-done': count === 0, 'is-button': variant === 'mobile' }"
    :data-testid="variant === 'mobile' ? 'nav-study-button' : 'nav-study'"
  >
    <UiBaseIcon v-if="variant === 'mobile'" :path="mdiCardsOutline" :size="20" w="w-5" h="h-5" aria-hidden="true" />
    <span v-else>{{ t('navbar.buttons.study') }}</span>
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
  border-radius: 6px;
  background: rgb(255 255 255 / 0.2);
  font-size: 12px;
  font-weight: 600;
  line-height: 20px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

/* The box is the one of the bell and the menu, and the number goes in it without one of its own. */
.study-header.is-button {
  min-width: 36px;
  height: 36px;
  justify-content: center;
  padding-inline: 8px;
  border-radius: 8px;
  background: rgb(255 255 255 / 0.1);
  transition: background-color 150ms;
}

.study-header.is-button:hover,
.study-header.is-button:focus-visible {
  background: rgb(255 255 255 / 0.2);
  color: #fff;
}

.is-button .study-header__count {
  min-width: 0;
  padding: 0;
  background: none;
  font-size: 14px;
}

/* The name of the site, three buttons and a count of two digits or more only just fit. */
@media (max-width: 359px) {
  .study-header.is-button {
    gap: 4px;
    padding-inline: 6px;
  }
}
</style>
