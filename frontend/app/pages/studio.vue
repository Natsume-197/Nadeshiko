<script setup lang="ts">
import {
  mdiBookCheckOutline, mdiCardsOutline, mdiClose, mdiCogOutline, mdiHeartPulse,
  mdiIdeogramCjkVariant, mdiMagnify, mdiPlus,
} from '@mdi/js';
import { splitLocalePrefix } from '~/utils/routes';
import type { HealthSession } from '~/utils/liveLeeches';

definePageMeta({
  robots: false,
  middleware: [
    'auth',
    'locale-preference',
    (to) => {
      const path = to.path.replace(/\/+$/, '');
      if (splitLocalePrefix(path).localizedPath === '/studio') {
        return navigateTo({ path: path + '/vocabulary', query: to.query, hash: to.hash }, { replace: true });
      }
    },
  ],
});
const { t } = useI18n();
const localePath = useLocalePath();
const route = useRoute();
const account = userStore();
const count = ref<number | null>(null);
const session = shallowRef<HealthSession | null>(null);
provide('cardHealthCount', count);
provide('cardHealthSession', session);

const query = ref('');
const searching = ref(false);
const searchInput = ref<HTMLInputElement>();
async function toggleSearch() {
  searching.value = !searching.value;
  if (searching.value) {
    await nextTick();
    searchInput.value?.focus();
  }
}
const tabs = ref<HTMLElement>();
const current = computed(() => splitLocalePrefix(route.path).localizedPath.replace(/\/+$/, ''));
const items = computed(() => [
  { path: '/studio/vocabulary', icon: mdiBookCheckOutline, label: t('accountSettings.tabs.vocabulary') },
  { path: '/studio/kanji', icon: mdiIdeogramCjkVariant, label: t('myKanji.title') },
  { path: '/studio/card-health', icon: mdiHeartPulse, label: t('mining.tabs.leeches'), badge: count.value },
  { path: '/studio/anki', icon: mdiCardsOutline, label: 'Anki' },
]);
useSeoMeta({ title: () => (items.value.find(i => i.path === current.value)?.label || '') + ' · Nadeshiko Studio' });

function search() {
  const q = query.value.trim();
  if (q) void navigateTo({ path: localePath('/studio/vocabulary'), query: { q } });
}

function revealTab() {
  const bar = tabs.value;
  const active = bar?.querySelector<HTMLElement>('[aria-current="page"]');
  if (!bar || !active || bar.scrollWidth <= bar.clientWidth) return;
  bar.scrollLeft = active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2;
}

onMounted(revealTab);
watch(current, () => {
  query.value = '';
  searching.value = false;
  revealTab();
}, { flush: 'post' });
watch(() => account.userId, () => {
  session.value = null;
  count.value = null;
});
</script>

<template>
  <div class="nd-page px-4 text-ink md:px-0">
    <div class="mx-auto max-w-[86rem]">
      <div class="flex min-h-14 items-center gap-2 sm:gap-3">
        <NuxtLink :to="localePath('/studio/vocabulary')" :class="{ 'hidden sm:block': searching }" class="me-auto text-2xl font-bold tracking-tight" aria-label="Nadeshiko Studio">
          Studio
        </NuxtLink>
        <template v-if="current !== '/studio/vocabulary'">
          <button type="button" class="grid size-9 shrink-0 place-items-center rounded-full text-ink-muted hover:bg-surface-lift sm:hidden"
            :aria-label="searching ? t('common.cancel') : t('studio.search')" :aria-expanded="searching" @click="toggleSearch">
            <UiBaseIcon :path="searching ? mdiClose : mdiMagnify" size="21" />
          </button>
          <search class="relative min-w-0 flex-1 sm:block sm:w-72 sm:flex-none" :class="{hidden: !searching}" @keydown.esc="searching = false">
            <form @submit.prevent="search">
              <UiBaseIcon :path="mdiMagnify" size="18" class="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-muted"/>
              <input ref="searchInput" v-model="query" class="nd-input !rounded-full !bg-surface !ps-9 !text-sm" type="search"
                :placeholder="t('studio.search')" :aria-label="t('studio.search')" />
            </form>
          </search>
          <NuxtLink :to="{path:localePath('/studio/vocabulary'),query:{add:'1'}}"
            class="flex h-9 shrink-0 items-center gap-1 rounded-full bg-brand/10 px-2.5 text-sm font-semibold text-brand hover:bg-brand/20 sm:px-4"
            :aria-label="t('vocabulary.header.addWords')" :title="t('vocabulary.header.addWords')">
            <UiBaseIcon :path="mdiPlus" size="18" /><span class="hidden sm:inline">{{ t('vocabulary.header.addWords') }}</span>
          </NuxtLink>
        </template>
        <NuxtLink :to="localePath('/user/settings')" class="grid size-9 shrink-0 place-items-center rounded-full text-ink-muted hover:bg-surface-lift hover:text-ink"
          :aria-label="t('navbar.buttons.settings')" :title="t('navbar.buttons.settings')">
          <UiBaseIcon :path="mdiCogOutline" size="21" />
        </NuxtLink>
      </div>
      <nav ref="tabs" aria-label="Nadeshiko Studio" class="studio-tabs relative mb-5 flex justify-between overflow-x-auto border-b border-line-subtle sm:mb-6 sm:justify-start sm:gap-7">
        <NuxtLink v-for="item in items" :key="item.path" :to="localePath(item.path)"
          :aria-current="current === item.path ? 'page' : undefined"
          :aria-label="item.label" :title="item.label"
          class="flex min-h-12 min-w-10 shrink-0 items-center justify-center gap-1.5 border-b-2 sm:gap-2 text-sm font-semibold transition-colors"
          :class="current === item.path ? 'border-brand text-brand' : 'border-transparent text-ink-muted hover:text-ink'">
          <UiBaseIcon :path="item.icon" size="19" />
          <span :class="{ 'hidden sm:inline': current !== item.path }">{{ item.label }}</span>
          <span v-if="item.badge" class="hidden rounded-md bg-surface-lift sm:inline px-1.5 text-xs tabular-nums">{{ item.badge.toLocaleString() }}</span>
        </NuxtLink>
      </nav>
      <div class="nd-settings-content settings-content"><NuxtPage /></div>
    </div>
  </div>
</template>

<style scoped>
.studio-tabs { scrollbar-width: none; }
.studio-tabs::-webkit-scrollbar { display: none; }
</style>
