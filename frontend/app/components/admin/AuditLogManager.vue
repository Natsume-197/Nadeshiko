<script setup lang="ts">
import { mdiHistory, mdiRefresh } from '@mdi/js';
import type { AdminAuditEntry } from '@brigadasos/nadeshiko-sdk';
import { handleApiError } from '~/utils/apiError';
import AdminUiEmpty from './ui/Empty.vue';
import AdminUiPageHeader from './ui/PageHeader.vue';
import AdminUiPagination from './ui/Pagination.vue';
import { auditActionKey, auditSummary } from './auditFormat';

/** Filter values: a whole group ends in a dot, the rest are single actions. */
const ACTION_FILTERS = [
  'user.',
  'user.role',
  'user.quota',
  'user.ban',
  'user.unban',
  'user.impersonate',
  'user.sessions_revoked',
  'user.deleted',
  'patreon.unlinked',
  'feedback.',
  'anki.',
] as const;

const { t } = useI18n();
const { formatNumber, formatDate, formatRelativeTime } = useFormat();
const localePath = useLocalePath();

const items = ref<AdminAuditEntry[]>([]);
const total = ref(0);
const action = ref('');
const offset = ref(0);
const isLoading = ref(false);
const limit = 25;

const mounted = ref(false);
onMounted(() => (mounted.value = true));

let latest = 0;

async function fetchLog(nextOffset = offset.value) {
  const request = ++latest;
  isLoading.value = true;
  try {
    const query: Record<string, string | number> = { limit, offset: nextOffset };
    if (action.value) query.action = action.value;
    const result = await useNadeshikoSdk().listAdminAuditLog(query);
    if (request !== latest) return;
    items.value = result.items ?? [];
    total.value = result.total ?? 0;
    offset.value = nextOffset;
  } catch (error) {
    if (request !== latest) return;
    handleApiError('admin:audit-fetch-failed', error, { toastKey: 'adminAudit.loadError' });
  } finally {
    if (request === latest) isLoading.value = false;
  }
}

watch(action, () => fetchLog(0));

const page = computed(() => Math.floor(offset.value / limit) + 1);

function goToPage(next: number) {
  const nextOffset = (next - 1) * limit;
  if (nextOffset < 0 || nextOffset >= total.value) return;
  void fetchLog(nextOffset);
}

function filterLabel(value: string): string {
  return value.endsWith('.') ? t(`adminAudit.groups.${value.slice(0, -1)}`) : t(auditActionKey(value));
}

onMounted(() => fetchLog(0));
</script>

<template>
  <div data-testid="admin-audit" class="space-y-5">
    <AdminUiPageHeader :title="t('adminAudit.title')" :count="formatNumber(total)">
      <template #actions>
        <select v-model="action" data-testid="audit-action" class="nd-select !h-8 !text-sm">
          <option value="">{{ t('adminAudit.allActions') }}</option>
          <option v-for="a in ACTION_FILTERS" :key="a" :value="a">{{ filterLabel(a) }}</option>
        </select>
        <button type="button" :disabled="mounted && isLoading" class="nd-btn !h-8 !text-sm" @click="fetchLog()">
          <UiBaseIcon :path="mdiRefresh" :size="15" w="w-4" h="h-4" :class="{ 'animate-spin': mounted && isLoading }" />
          <span>{{ t('adminLayout.reload') }}</span>
        </button>
      </template>
    </AdminUiPageHeader>

    <div v-if="!isLoading && !items.length" class="nd-admin-table-wrap">
      <AdminUiEmpty :icon="mdiHistory" :text="t('adminAudit.empty')" />
    </div>

    <div v-else class="nd-admin-table-wrap">
      <table class="nd-admin-table min-w-[720px]">
        <tbody>
          <tr v-for="entry in items" :key="entry.id" data-testid="audit-row">
            <td class="whitespace-nowrap text-xs tabular-nums text-ink-muted" :title="formatDate(entry.createdAt, 'dateTime')">
              {{ formatRelativeTime(entry.createdAt) }}
            </td>
            <td class="text-sm text-ink-muted">{{ entry.actorName ?? '—' }}</td>
            <td class="text-sm font-medium text-ink">{{ t(auditActionKey(entry.action)) }}</td>
            <td class="text-sm">
              <NuxtLink
                v-if="entry.targetUserId && entry.targetExists"
                :to="localePath({ path: '/admin/users', query: { user: entry.targetUserId } })"
                class="text-brand hover:underline"
              >
                {{ entry.targetLabel ?? `#${entry.targetUserId}` }}
              </NuxtLink>
              <span v-else class="text-ink-muted">{{ entry.targetLabel ?? '—' }}</span>
            </td>
            <td class="max-w-[18rem] truncate text-xs text-ink-muted" data-testid="audit-summary">
              {{ auditSummary(entry, t, formatNumber) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <AdminUiPagination :page="page" :page-size="limit" :total="total" @update:page="goToPage" />
  </div>
</template>
