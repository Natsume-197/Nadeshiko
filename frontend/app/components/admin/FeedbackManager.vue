<script setup lang="ts">
import { useTimeoutFn } from '@vueuse/core';
import { mdiCommentTextOutline, mdiMagnify, mdiOpenInNew, mdiRefresh } from '@mdi/js';
import type { AdminFeedback } from '@brigadasos/nadeshiko-sdk';
import { handleApiError } from '~/utils/apiError';
import AdminUiBadge from './ui/Badge.vue';
import AdminUiEmpty from './ui/Empty.vue';
import AdminUiPageHeader from './ui/PageHeader.vue';
import AdminUiPagination from './ui/Pagination.vue';
import AdminUiSegmented, { type AdminSegment } from './ui/Segmented.vue';

type Status = 'open' | 'handled' | 'all';

const { t } = useI18n();
const { formatNumber, formatDate, formatRelativeTime } = useFormat();
const localePath = useLocalePath();
const { refresh: refreshOverview } = useAdminOverview();

const items = ref<AdminFeedback[]>([]);
const total = ref(0);
const openCount = ref<number | null>(null);
const status = ref<Status>('open');
const search = ref('');
const offset = ref(0);
const isLoading = ref(false);
const updating = ref<number | null>(null);
const limit = 25;

const mounted = ref(false);
onMounted(() => (mounted.value = true));

const statusOptions = computed<AdminSegment<Status>[]>(() => [
  { value: 'open', label: t('adminFeedback.status.open'), count: openCount.value },
  { value: 'handled', label: t('adminFeedback.status.handled') },
  { value: 'all', label: t('adminFeedback.status.all') },
]);

let latest = 0;

async function fetchFeedback(nextOffset = offset.value) {
  const request = ++latest;
  isLoading.value = true;
  try {
    const query: Record<string, string | number> = { status: status.value, limit, offset: nextOffset };
    if (search.value.trim()) query.search = search.value.trim();
    const result = await useNadeshikoSdk().listAdminFeedback(query);
    if (request !== latest) return;
    items.value = result.items ?? [];
    total.value = result.total ?? 0;
    openCount.value = result.openCount ?? 0;
    offset.value = nextOffset;
  } catch (error) {
    if (request !== latest) return;
    handleApiError('admin:feedback-fetch-failed', error, { toastKey: 'adminFeedback.loadError' });
  } finally {
    if (request === latest) isLoading.value = false;
  }
}

const { start: scheduleSearch } = useTimeoutFn(() => fetchFeedback(0), 300, { immediate: false });
watch(search, () => scheduleSearch());
watch(status, () => fetchFeedback(0));

const page = computed(() => Math.floor(offset.value / limit) + 1);

function goToPage(next: number) {
  const nextOffset = (next - 1) * limit;
  if (nextOffset < 0 || nextOffset >= total.value) return;
  fetchFeedback(nextOffset);
}

async function setHandled(item: AdminFeedback, handled: boolean) {
  updating.value = item.id;
  try {
    await useNadeshikoSdk().updateAdminFeedback({ feedbackId: item.id, handled });
  } catch (error) {
    handleApiError('admin:feedback-update-failed', error, {
      toastKey: 'adminFeedback.updateError',
      context: { 'feedback.id': String(item.id) },
    });
    return;
  } finally {
    updating.value = null;
  }
  // The open count and the page both move; refetch rather than patching in place.
  const lastOnPage = items.value.length === 1 && offset.value > 0 && status.value !== 'all';
  await fetchFeedback(lastOnPage ? offset.value - limit : offset.value);
  void refreshOverview();
}

function sender(item: AdminFeedback): string {
  return item.username || item.email || t('adminFeedback.anonymous');
}

/** `/en/search/%E7%8C%AB` reads as `/en/search/猫`; a malformed escape is shown as sent. */
function readablePath(path: string): string {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

function replyHref(item: AdminFeedback): string | null {
  if (!item.email) return null;
  return `mailto:${item.email}?subject=${encodeURIComponent(t('adminFeedback.replySubject'))}`;
}

onMounted(() => fetchFeedback(0));
</script>

<template>
  <div data-testid="admin-feedback" class="space-y-5">
    <AdminUiPageHeader :title="t('adminFeedback.title')" :count="openCount == null ? null : formatNumber(openCount)">
      <template #actions>
        <button
          type="button"
          data-testid="feedback-refresh"
          :disabled="mounted && isLoading"
          class="nd-btn !h-8 !text-sm"
          @click="fetchFeedback()"
        >
          <UiBaseIcon :path="mdiRefresh" :size="15" w="w-4" h="h-4" :class="{ 'animate-spin': mounted && isLoading }" />
          <span>{{ t('adminLayout.reload') }}</span>
        </button>
      </template>
    </AdminUiPageHeader>

    <div class="flex flex-wrap items-center gap-2">
      <AdminUiSegmented v-model="status" :options="statusOptions" testid-prefix="feedback-status" />
      <div class="relative w-full sm:w-72">
        <UiBaseIcon
          :path="mdiMagnify"
          :size="15"
          w="w-4"
          h="h-4"
          class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted"
        />
        <input
          v-model="search"
          data-testid="feedback-search"
          type="search"
          :placeholder="t('adminFeedback.search')"
          class="nd-input !h-8 !pl-8 !text-sm"
        />
      </div>
    </div>

    <div v-if="isLoading && !items.length" role="status" class="space-y-3">
      <div v-for="n in 4" :key="n" class="h-24 animate-pulse rounded-lg border border-hairline bg-surface-lift/40" />
    </div>

    <div v-else-if="!items.length" class="nd-admin-table-wrap">
      <AdminUiEmpty :icon="mdiCommentTextOutline" :text="t('adminFeedback.empty')" />
    </div>

    <ul v-else class="space-y-3">
      <li
        v-for="item in items"
        :key="item.id"
        data-testid="feedback-item"
        class="nd-admin-card rounded-lg border border-hairline bg-card-background"
        :class="{ 'opacity-70': item.handledAt }"
      >
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-hairline px-4 py-2 text-xs text-ink-muted">
          <NuxtLink
            v-if="item.userId"
            :to="localePath({ path: '/admin/users', query: { user: item.userId } })"
            class="font-medium text-ink hover:underline"
          >
            {{ sender(item) }}
          </NuxtLink>
          <span v-else class="font-medium text-ink">{{ sender(item) }}</span>
          <span v-if="item.username && item.email" class="text-ink-muted">{{ item.email }}</span>
          <span :title="formatDate(item.createdAt, 'dateTime')" class="tabular-nums">
            · {{ formatRelativeTime(item.createdAt) }}
          </span>
          <AdminUiBadge v-if="item.handledAt" tone="success" dot>{{ t('adminFeedback.status.handled') }}</AdminUiBadge>
          <span class="ml-auto font-mono text-xs">#{{ item.id }}</span>
        </div>

        <p class="whitespace-pre-wrap break-words px-4 py-3 text-sm leading-relaxed text-ink" data-testid="feedback-body">
          {{ item.body }}
        </p>

        <div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pb-3 text-xs text-ink-muted">
          <a
            v-if="item.pagePath"
            :href="item.pagePath"
            target="_blank"
            rel="noopener"
            class="max-w-[22rem] truncate font-mono text-xs text-ink-muted hover:underline"
          >
            {{ readablePath(item.pagePath) }}
          </a>
          <span v-if="item.locale">{{ item.locale }}</span>
          <span v-if="item.country">{{ item.country }}</span>
          <span v-if="item.appVersion" class="font-mono text-xs">v{{ item.appVersion }}</span>

          <div class="ml-auto flex items-center gap-2">
            <a
              v-if="item.replayUrl"
              :href="item.replayUrl"
              target="_blank"
              rel="noopener"
              data-testid="feedback-replay"
              class="nd-btn !h-7 !text-xs"
            >
              <UiBaseIcon :path="mdiOpenInNew" :size="13" w="w-3.5" h="h-3.5" />
              {{ t('adminFeedback.replay') }}
            </a>
            <a v-if="item.email" :href="replyHref(item) ?? undefined" data-testid="feedback-reply" class="nd-btn !h-7 !text-xs">
              {{ t('adminFeedback.reply') }}
            </a>
            <button
              type="button"
              data-testid="feedback-toggle"
              :disabled="updating === item.id"
              :class="item.handledAt ? 'nd-btn' : 'nd-btn-accent'"
              class="!h-7 !text-xs"
              @click="setHandled(item, !item.handledAt)"
            >
              <span v-if="updating === item.id" class="nd-spinner" />
              {{ item.handledAt ? t('adminFeedback.reopen') : t('adminFeedback.markHandled') }}
            </button>
          </div>
        </div>
      </li>
    </ul>

    <AdminUiPagination :page="page" :page-size="limit" :total="total" @update:page="goToPage" />
  </div>
</template>
