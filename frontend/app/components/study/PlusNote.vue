<script setup lang="ts">
import { mdiCreation } from '@mdi/js';
import { OPERATOR_HUES } from '~/utils/searchPopover';

/** Something is part of Plus, for who has not: the same soft box as in the grammar filters of the search. It never stands
 * in the way of what they do. */
const props = defineProps<{
  title: string;
  text: string;
  /** What it is about and where it is, for the site's figures. */
  feature: string;
  placement: string;
  /** It opens apart: there is something begun on this page. */
  apart?: boolean;
}>();

const { t } = useI18n();
const localePath = useLocalePath();

const report = (event: string) => usePostHog()?.capture(event, { placement: props.placement, feature: props.feature });
onMounted(() => report('plus_cta_shown'));
</script>

<template>
  <div class="plus-note" :style="{ '--op': OPERATOR_HUES.grammar }" data-testid="study-plus-note">
    <div class="plus-note__says">
      <p>{{ title }}</p>
      <small>{{ text }}</small>
    </div>
    <NuxtLink :to="localePath('/plus')" :target="apart ? '_blank' : undefined" class="plus-note__see" data-testid="study-plus-see" @click="report('plus_cta_clicked')">
      <UiBaseIcon :path="mdiCreation" w="w-4" h="h-4" :size="16" />
      {{ t('searchFilters.grammarComboSeePatreon') }}
    </NuxtLink>
  </div>
</template>

<style scoped>
.plus-note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  padding: 10px 12px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--op) 8%, transparent);
}

.plus-note__says {
  min-width: 0;
  flex: 1 1 17rem;
}

.plus-note__says p {
  font-size: 13px;
  font-weight: 600;
  line-height: 20px;
  color: var(--ink);
}

.plus-note__says small {
  display: block;
  font-size: 12px;
  line-height: 18px;
  color: var(--ink-muted);
  text-wrap: pretty;
}

.plus-note__see {
  display: inline-flex;
  min-height: 32px;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--op) 18%, transparent);
  font-size: 12px;
  font-weight: 600;
  color: color-mix(in srgb, var(--op) 45%, var(--ink));
  transition: background-color 0.15s;
}

.plus-note__see:hover {
  background: color-mix(in srgb, var(--op) 28%, transparent);
}
</style>
