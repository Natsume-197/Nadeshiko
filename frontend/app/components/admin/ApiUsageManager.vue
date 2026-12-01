<script setup lang="ts">
import { mdiChartBar, mdiRefresh } from '@mdi/js';
import type { AdminApiUsageRow } from '@brigadasos/nadeshiko-sdk';
import { handleApiError } from '~/utils/apiError';
import AdminUiBadge from './ui/Badge.vue';
import AdminUiEmpty from './ui/Empty.vue';
import AdminUiPageHeader from './ui/PageHeader.vue';
import AdminUiPagination from './ui/Pagination.vue';
import AdminUiStatStrip, { type AdminStat } from './ui/StatStrip.vue';

const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();

const items = ref<AdminApiUsageRow[]>([]);
const periods = ref<number[]>([]);
const period = ref<number | null>(null);
const total = ref(0);
const totalRequests = ref<number | null>(null);
const offset = ref(0);
const isLoading = ref(false);
const limit = 25;

const mounted = ref(false);
onMounted(() => (mounted.value = true));

let latest = 0;

async function fetchUsage(nextOffset = offset.value) {
  const request = ++latest;
  isLoading.value = true;
  try {
    const query: Record<string, number> = { limit, offset: nextOffset };
    if (period.value != null) query.period = period.value;
    const result = await useNadeshikoSdk().getAdminApiUsage(query);
    if (request !== latest) return;
    items.value = result.items ?? [];
    periods.value = result.periods ?? [];
    total.value = result.total ?? 0;
    totalRequests.value = result.totalRequests ?? 0;
    offset.value = nextOffset;
    if (period.value == null) period.value = result.period;
  } catch (error) {
    if (request !== latest) return;
    handleApiError('admin:api-usage-fetch-failed', error, { toastKey: 'adminUsage.loadError' });
  } finally {
    if (request === latest) isLoading.value = false;
  }
}

function changePeriod(value: number) {
  period.value = value;
  void fetchUsage(0);
}

const page = computed(() => Math.floor(offset.value / limit) + 1);

function goToPage(next: number) {
  const nextOffset = (next - 1) * limit;
  if (nextOffset < 0 || nextOffset >= total.value) return;
  void fetchUsage(nextOffset);
}

function periodLabel(value: number): string {
  return `${Math.floor(value / 100)}-${String(value % 100).padStart(2, '0')}`;
}

function percent(row: AdminApiUsageRow): number {
  if (row.monthlyQuotaLimit <= 0) return 0;
  return Math.round((row.requestCount / row.monthlyQuotaLimit) * 100);
}

const stats = computed<AdminStat[]>(() => [
  {
    id: 'requests',
    label: t('adminUsage.requests'),
    value: totalRequests.value == null ? null : formatNumber(totalRequests.value),
    testid: 'usage-total-requests',
  },
  {
    id: 'accounts',
    label: t('adminUsage.accounts'),
    value: totalRequests.value == null ? null : formatNumber(total.value),
  },
  {
    id: 'near-limit',
    label: t('adminUsage.nearLimit'),
    value: totalRequests.value == null ? null : formatNumber(items.value.filter((r) => percent(r) >= 80).length),
    sub: t('adminUsage.thisPage'),
    tone: items.value.some((r) => percent(r) >= 100) ? 'danger' : 'neutral',
  },
]);

onMounted(() => fetchUsage(0));
</script>

<template>
  <div data-testid="admin-usage" class="space-y-5">
    <AdminUiPageHeader :title="t('adminUsage.title')">
      <template #actions>
        <select
          v-if="periods.length"
          :value="period ?? undefined"
          data-testid="usage-period"
          class="nd-select !h-8 !text-sm"
          @change="changePeriod(Number(($event.target as HTMLSelectElement).value))"
        >
          <option v-for="p in periods" :key="p" :value="p">{{ periodLabel(p) }}</option>
        </select>
        <button
          type="button"
          :disabled="mounted && isLoading"
          class="nd-btn !h-8 !text-sm"
          @click="fetchUsage()"
        >
          <UiBaseIcon :path="mdiRefresh" :size="15" w="w-4" h="h-4" :class="{ 'animate-spin': mounted && isLoading }" />
          <span>{{ t('adminLayout.reload') }}</span>
        </button>
      </template>
    </AdminUiPageHeader>

    <AdminUiStatStrip :stats="stats" />

    <div v-if="!isLoading && !items.length" class="nd-admin-table-wrap">
      <AdminUiEmpty :icon="mdiChartBar" :text="t('adminUsage.empty')" />
    </div>

    <div v-else class="nd-admin-table-wrap">
      <table class="nd-admin-table min-w-[720px]">
        <thead>
          <tr>
            <th>{{ t('accountSettings.dashboard.table.name') }}</th>
            <th>{{ t('accountSettings.dashboard.table.role') }}</th>
            <th class="text-right">{{ t('adminUsage.requests') }}</th>
            <th class="w-56">{{ t('adminUsers.quota') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in items" :key="row.userId" data-testid="usage-row">
            <td>
              <NuxtLink
                :to="localePath({ path: '/admin/users', query: { user: row.userId } })"
                class="block max-w-[16rem] truncate font-medium text-ink hover:underline"
              >
                {{ row.name || '—' }}
              </NuxtLink>
              <div class="max-w-[16rem] truncate text-xs text-ink-muted">{{ row.email }}</div>
            </td>
            <td>
              <AdminUiBadge>{{ t(`accountSettings.dashboard.roles.${row.role}`) }}</AdminUiBadge>
            </td>
            <td class="text-right tabular-nums text-ink">{{ formatNumber(row.requestCount) }}</td>
            <td>
              <div class="flex items-center gap-2 whitespace-nowrap text-xs tabular-nums text-ink-muted">
                <div class="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-surface-lift">
                  <div
                    class="h-full rounded-full"
                    :class="percent(row) >= 100 ? 'bg-red-500' : percent(row) >= 80 ? 'bg-amber-500' : 'bg-brand'"
                    :style="{ width: `${Math.min(100, percent(row))}%` }"
                  />
                </div>
                <span data-testid="usage-percent">{{ percent(row) }}%</span>
                <span>/ {{ formatNumber(row.monthlyQuotaLimit) }}</span>
                <AdminUiBadge v-if="row.quotaSource !== 'tier'" tone="warning">
                  {{ t(`adminPatreon.quotaSource.${row.quotaSource}`) }}
                </AdminUiBadge>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <AdminUiPagination :page="page" :page-size="limit" :total="total" @update:page="goToPage" />
  </div>
</template>
