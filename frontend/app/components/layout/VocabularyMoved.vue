<script setup lang="ts">
import { mdiBookCheckOutline, mdiClose } from '@mdi/js';
import { vocabularyPath } from '~/utils/vocabularyDoor';

/** Where Vocabulary was in the Tools menu, for a few weeks: it is now My vocabulary, in the profile menu. Only whoever
 * had a vocabulary sees it, and it can be closed. */
defineProps<{ variant: 'dropdown' | 'drawer' }>();

const { t } = useI18n();
const localePath = useLocalePath();
const { shown, close } = useVocabularyMoved();
</script>

<template>
  <ClientOnly>
    <div
      v-if="shown"
      data-testid="nav-vocabulary-moved"
      class="flex items-start rounded-lg bg-lift"
      :class="variant === 'drawer' ? 'mx-3 my-1' : 'my-0.5'"
    >
      <NuxtLink
        :to="localePath(vocabularyPath('notice'))"
        class="flex min-w-0 flex-1 items-start gap-3 py-2.5"
        :class="variant === 'drawer' ? 'ps-2' : 'ps-3'"
      >
        <UiBaseIcon :path="mdiBookCheckOutline" :size="variant === 'drawer' ? 18 : 20" class="mt-0.5 shrink-0 text-ink-muted" />
        <span class="min-w-0">
          <span class="block text-sm font-semibold text-ink">{{ t('navbar.vocabularyMoved.title') }}</span>
          <span class="block text-xs font-normal text-ink-muted">{{ t('navbar.vocabularyMoved.where') }}</span>
        </span>
      </NuxtLink>
      <button
        type="button"
        class="m-1.5 grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-ink-faint transition-colors hover:bg-lift-strong hover:text-ink"
        :aria-label="t('navbar.vocabularyMoved.close')"
        data-testid="nav-vocabulary-moved-close"
        @click="close"
      >
        <UiBaseIcon :path="mdiClose" :size="14" />
      </button>
    </div>
  </ClientOnly>
</template>
