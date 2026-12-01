<script setup lang="ts">
import { mdiBookAlertOutline, mdiRefresh } from '@mdi/js';
import type { AdminDictionariesOverview } from '@brigadasos/nadeshiko-sdk';
import { handleApiError } from '~/utils/apiError';
import { formatBytes } from '~/utils/formatBytes';
import AdminUiBadge from './ui/Badge.vue';
import AdminUiCard from './ui/Card.vue';
import AdminUiEmpty from './ui/Empty.vue';
import AdminUiPageHeader from './ui/PageHeader.vue';
import AdminUiStatStrip, { type AdminStat } from './ui/StatStrip.vue';

const { t } = useI18n();
const { formatNumber, formatRelativeTime } = useFormat();
const localePath = useLocalePath();

const data = ref<AdminDictionariesOverview | null>(null);
const isLoading = ref(false);
const mounted = ref(false);
onMounted(() => (mounted.value = true));

async function load() {
  isLoading.value = true;
  try {
    data.value = await useNadeshikoSdk().getAdminDictionaries();
  } catch (error) {
    handleApiError('admin:dictionaries-fetch-failed', error, { toastKey: 'adminDictionaries.loadError' });
  } finally {
    isLoading.value = false;
  }
}

const stats = computed<AdminStat[]>(() => {
  const d = data.value;
  return [
    {
      id: 'ready',
      label: t('adminDictionaries.files'),
      value: d ? formatNumber(d.artifacts.ready) : null,
      sub: d?.artifacts.processing ? t('adminDictionaries.processing', { n: d.artifacts.processing }) : undefined,
    },
    {
      id: 'failed',
      label: t('adminDictionaries.failed'),
      value: d ? formatNumber(d.artifacts.failed) : null,
      tone: d && d.artifacts.failed > 0 ? 'danger' : 'neutral',
      testid: 'dict-failed',
    },
    {
      id: 'indexed',
      label: t('adminDictionaries.indexed'),
      value: d ? formatBytes(d.artifacts.indexedBytes) : null,
      sub: d ? `${formatBytes(d.artifacts.zipBytes)} zip` : undefined,
      testid: 'dict-indexed',
    },
    {
      id: 'accounts',
      label: t('adminUsage.accounts'),
      value: d ? formatNumber(d.accounts) : null,
      sub: d ? t('adminDictionaries.links', { n: formatNumber(d.links) }) : undefined,
    },
  ];
});

onMounted(load);
</script>

<template>
  <div data-testid="admin-dictionaries" class="space-y-5">
    <AdminUiPageHeader :title="t('adminDictionaries.title')">
      <template #actions>
        <AdminUiBadge v-if="data && !data.enabled" tone="warning" data-testid="dict-disabled">
          {{ t('adminDictionaries.off') }}
        </AdminUiBadge>
        <AdminUiBadge v-if="data?.pendingUploads" tone="info">
          {{ t('adminDictionaries.pendingUploads', { n: data.pendingUploads }) }}
        </AdminUiBadge>
        <button type="button" :disabled="mounted && isLoading" class="nd-btn !h-8 !text-sm" @click="load">
          <UiBaseIcon :path="mdiRefresh" :size="15" w="w-4" h="h-4" :class="{ 'animate-spin': mounted && isLoading }" />
          <span>{{ t('adminLayout.reload') }}</span>
        </button>
      </template>
    </AdminUiPageHeader>

    <AdminUiStatStrip :stats="stats" />

    <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
    <AdminUiCard :title="t('adminDictionaries.problems')" flush>
      <AdminUiEmpty v-if="data && !data.problems.length" :icon="mdiBookAlertOutline" :text="t('adminDictionaries.noProblems')" />
      <ul v-else class="divide-y divide-hairline" data-testid="dict-problems">
        <li v-for="p in data?.problems ?? []" :key="p.id" class="space-y-1 px-4 py-3 text-sm">
          <div class="flex flex-wrap items-center gap-2">
            <AdminUiBadge :tone="p.status === 'failed' ? 'danger' : 'warning'" dot>
              {{ t(`adminDictionaries.status.${p.status}`) }}
            </AdminUiBadge>
            <span class="font-medium text-ink">{{ p.title }}</span>
            <span class="text-xs text-ink-muted">{{ p.revision }} · {{ formatBytes(p.zipBytes) }}</span>
            <span class="ml-auto text-xs tabular-nums text-ink-muted">{{ formatRelativeTime(p.createdAt) }}</span>
          </div>
          <p v-if="p.errorMessage" class="break-words text-xs text-red-400">{{ p.errorMessage }}</p>
          <div v-if="p.accounts.length" class="flex flex-wrap gap-x-3 text-xs">
            <NuxtLink
              v-for="a in p.accounts"
              :key="a.userId"
              :to="localePath({ path: '/admin/users', query: { user: a.userId } })"
              class="text-brand hover:underline"
            >
              {{ a.email }}
            </NuxtLink>
          </div>
        </li>
      </ul>
    </AdminUiCard>

    <AdminUiCard :title="t('adminDictionaries.topAccounts')" flush>
      <div v-if="data && !data.topAccounts.length" class="px-4 py-6 text-center text-sm text-ink-muted">—</div>
      <table v-else class="nd-admin-table">
        <tbody>
          <tr v-for="a in data?.topAccounts ?? []" :key="a.userId" data-testid="dict-top-row">
            <td>
              <NuxtLink
                :to="localePath({ path: '/admin/users', query: { user: a.userId } })"
                class="font-medium text-ink hover:underline"
              >
                {{ a.name || a.email }}
              </NuxtLink>
              <div class="text-xs text-ink-muted">{{ a.email }}</div>
            </td>
            <td class="text-right text-xs tabular-nums text-ink-muted">{{ formatNumber(a.dictionaries) }}</td>
            <td class="text-right tabular-nums text-ink">{{ formatBytes(a.indexedBytes) }}</td>
          </tr>
        </tbody>
      </table>
    </AdminUiCard>
    </div>
  </div>
</template>
