<script setup lang="ts">
import { mdiCardsOutline } from '@mdi/js';

/** What a deck is for, told to whoever makes one: nobody needs a deck for each anime. */
const { t } = useI18n();
</script>

<template>
  <div class="new-tip" data-testid="study-new-tip">
    <UiBaseIcon :path="mdiCardsOutline" w="w-5" h="h-5" :size="20" />
    <div>
      <p>{{ t('study.new.oneForAll') }}</p>
      <p class="new-tip__more">{{ t('study.new.oneForAllMore') }}</p>
    </div>
  </div>
</template>

<style scoped>
.new-tip {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 20px;
  padding: 12px 14px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--study-new) 12%, transparent);
  font-size: 14px;
  line-height: 20px;
  color: var(--ink);
  text-wrap: pretty;
}

.new-tip > :first-child {
  flex-shrink: 0;
  color: var(--study-new);
}

.new-tip__more {
  margin-top: 2px;
  font-size: 13px;
  color: var(--ink-muted);
}
</style>
