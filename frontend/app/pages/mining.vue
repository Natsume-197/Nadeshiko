<script setup lang="ts">
import { useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { mdiArrowRight, mdiBookCheckOutline, mdiHeartPulse, mdiLogin, mdiPickaxe, mdiSync } from '@mdi/js';
import { miningSettingsPath } from '~/utils/miningSettings';

const { t } = useI18n();
const localePath = useLocalePath();
const route = useRoute();
const store = userStore();
const { openLoginModal } = useLoginModal();
const isAuth = computed(() => store.isLoggedIn);

definePageMeta({
  robots: false,
  middleware: ['locale-preference'],
});

const seoTitle = computed(() => t('navbar.buttons.mining'));
const seoDescription = computed(() => t('mining.guest.subtitle'));
useSeoMeta({
  title: () => seoTitle.value,
  description: () => seoDescription.value,
  ogTitle: () => seoTitle.value,
  ogDescription: () => seoDescription.value,
});

// A guest can sign in without leaving the old bookmark.
watch(isAuth, (loggedIn) => {
  if (loggedIn) {
    void navigateTo({ path: localePath(miningSettingsPath(route.path)), query: route.query, hash: route.hash }, { replace: true });
  }
});
</script>

<template>
  <div v-if="!isAuth" class="nd-page-narrow px-4 md:px-0 py-10 md:py-16 text-ink" data-testid="mining-guest">
    <header class="mb-8">
      <div
        class="mb-4 inline-flex size-11 items-center justify-center rounded-xl border border-line-subtle bg-card text-brand"
      >
        <UiBaseIcon :path="mdiPickaxe" size="22" />
      </div>
      <h1 class="text-balance text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
        {{ t('mining.guest.title') }}
      </h1>
      <p class="mt-2.5 max-w-2xl text-pretty text-sm sm:text-base leading-relaxed text-ink-muted">
        {{ t('mining.guest.subtitle') }}
      </p>

      <div class="mt-6 flex flex-wrap items-center gap-3">
        <button
          type="button"
          class="nd-btn-accent"
          data-testid="mining-guest-login"
          @click="openLoginModal('mining')"
        >
          <UiBaseIcon :path="mdiLogin" size="16" />
          {{ t('navbar.buttons.login') }}
        </button>
        <NuxtLink :to="localePath('/media')" class="nd-btn" data-testid="mining-guest-catalog">
          {{ t('mining.guest.browseMedia') }}
          <UiBaseIcon :path="mdiArrowRight" size="15" />
        </NuxtLink>
      </div>
    </header>

    <div class="grid gap-4 sm:grid-cols-3">
      <section class="rounded-xl border border-line-subtle bg-card p-5">
        <div
          class="mb-3 inline-flex size-9 items-center justify-center rounded-lg border border-line-subtle bg-surface-lift text-ink-muted"
        >
          <UiBaseIcon :path="mdiBookCheckOutline" size="18" />
        </div>
        <h2 class="text-base font-semibold text-ink">
          {{ t('accountSettings.tabs.vocabulary') }}
        </h2>
        <p class="mt-1.5 text-pretty text-xs sm:text-sm leading-relaxed text-ink-muted">
          {{ t('mining.guest.vocabularyDesc') }}
        </p>
      </section>

      <section class="rounded-xl border border-line-subtle bg-card p-5">
        <div
          class="mb-3 inline-flex size-9 items-center justify-center rounded-lg border border-line-subtle bg-surface-lift text-ink-muted"
        >
          <UiBaseIcon :path="mdiHeartPulse" size="18" />
        </div>
        <h2 class="text-base font-semibold text-ink">
          {{ t('mining.tabs.leeches') }}
        </h2>
        <p class="mt-1.5 text-pretty text-xs sm:text-sm leading-relaxed text-ink-muted">
          {{ t('mining.guest.leechesDesc') }}
        </p>
      </section>

      <section class="rounded-xl border border-line-subtle bg-card p-5">
        <div
          class="mb-3 inline-flex size-9 items-center justify-center rounded-lg border border-line-subtle bg-surface-lift text-ink-muted"
        >
          <UiBaseIcon :path="mdiSync" size="18" />
        </div>
        <h2 class="text-base font-semibold text-ink">
          {{ t('accountSettings.tabs.sync') }}
        </h2>
        <p class="mt-1.5 text-pretty text-xs sm:text-sm leading-relaxed text-ink-muted">
          {{ t('mining.guest.ankiDesc') }}
        </p>
      </section>
    </div>
  </div>
</template>
