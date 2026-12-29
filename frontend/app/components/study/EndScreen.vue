<script setup lang="ts">
/** A stop in a session, or its end while the start page can't have it: what was done, what comes next. No streaks and no
 * trophies. */
defineProps<{
  title: string;
  icon: string;
  /** Answers of this device that the server does not have yet. */
  pending?: number;
}>();

const { t } = useI18n();
const localePath = useLocalePath();
// Where the focus was, the card or its buttons, is gone.
const heading = ref<HTMLElement | null>(null);
const id = useId();
onMounted(() => heading.value?.focus({ preventScroll: true }));
</script>

<template>
  <section class="session-end" :aria-labelledby="id" data-testid="study-end">
    <span class="session-end__mark" aria-hidden="true"><UiBaseIcon :path="icon" :size="30" /></span>
    <h1 :id="id" ref="heading" class="session-end__title" tabindex="-1">{{ title }}</h1>
    <slot />
    <p v-if="pending" class="session-end__next" role="status">
      {{ t('study.review.unsent', { count: pending }, pending) }}
    </p>
    <div class="session-end__actions">
      <slot name="first" />
      <NuxtLink :to="localePath('/study')" :class="$slots.first ? 'nd-btn' : 'nd-btn-accent'" data-testid="study-end-back">{{ t('study.end.back') }}</NuxtLink>
      <slot name="actions" />
    </div>
  </section>
</template>

<style scoped>
.session-end {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 12dvh 20px 40px;
  text-align: center;
}

.session-end__mark {
  display: grid;
  place-items: center;
  width: 60px;
  height: 60px;
  border-radius: 50%;
  background: var(--surface-hover);
  color: var(--ink-muted);
}

.session-end__title {
  margin-top: 8px;
  font-size: 26px;
  font-weight: 700;
  outline: none;
}

.session-end :slotted(.session-end__today) {
  font-size: 18px;
}

.session-end__next,
.session-end :slotted(.session-end__next) {
  max-width: 44ch;
  color: var(--ink-muted);
}

.session-end__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 18px;
}

.session-end__actions > *,
.session-end__actions > :slotted(*) {
  height: 46px;
  padding-inline: 20px;
  font-size: 15px;
}
</style>
