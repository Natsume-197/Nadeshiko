<script setup lang="ts">
import { useTimeoutFn } from '@vueuse/core';
import {
  mdiAccountOutline,
  mdiArrowRight,
  mdiBellOutline,
  mdiBullhornOutline,
  mdiClose,
  mdiEmailOutline,
  mdiEarth,
  mdiHeartOutline,
  mdiMagnify,
  mdiPlus,
  mdiSend,
} from '@mdi/js';
import type { ListAdminNotificationBroadcastsResponse } from '@brigadasos/nadeshiko-sdk';
import { handleApiError } from '~/utils/apiError';
import { useToastError, useToastSuccess } from '~/utils/toast';
import AdminUiBadge, { type AdminTone } from './ui/Badge.vue';
import AdminUiCard from './ui/Card.vue';
import AdminUiEmpty from './ui/Empty.vue';
import AdminUiSegmented, { type AdminSegment } from './ui/Segmented.vue';
import AdminUiSwitch from './ui/Switch.vue';

type BroadcastItem = ListAdminNotificationBroadcastsResponse['items'][number];
type Kind = BroadcastItem['kind'];
type Audience = BroadcastItem['audience'];

const { t } = useI18n();
const { formatDate, formatNumber } = useFormat();
const route = useRoute();
const sdk = useNadeshikoSdk();
const isLoading = ref(false);
const loaded = ref(false);
const mounted = ref(false);
onMounted(() => (mounted.value = true));

// Send form state
const audience = ref<Audience>(route.query.userId ? 'USER' : 'ALL');

/** "Pinned" is the official-notice kind, kept at the top of the bell. It suits a message to everyone, not one person,
 * so it follows the audience until the admin flips it. */
const pinned = ref(audience.value !== 'USER');
watch(audience, (value) => {
  pinned.value = value !== 'USER';
});
const kind = computed<Kind>(() => (pinned.value ? 'site-announcement' : 'admin-message'));

interface Recipient {
  id: number;
  name: string;
  email: string;
}

const queryUserId = Number(route.query.userId);
const recipient = ref<Recipient | null>(
  Number.isInteger(queryUserId) && queryUserId > 0
    ? { id: queryUserId, name: typeof route.query.username === 'string' ? route.query.username : `#${queryUserId}`, email: '' }
    : null,
);
const targetUserId = computed(() => recipient.value?.id ?? null);
const userQuery = ref('');
const userHits = ref<Recipient[]>([]);
let latestUserSearch = 0;

async function searchUsers() {
  const q = userQuery.value.trim();
  const request = ++latestUserSearch;
  if (q.length < 2) {
    userHits.value = [];
    return;
  }
  try {
    const res = await sdk.getAdminUsersWithProviders({ search: q, limit: 6, offset: 0 });
    if (request !== latestUserSearch) return;
    userHits.value = (res.users ?? []).map((u) => ({ id: u.id, name: u.name, email: u.email }));
  } catch (err) {
    handleApiError('admin:notifications-user-search-failed', err, { toastKey: false });
  }
}

const { start: scheduleUserSearch } = useTimeoutFn(searchUsers, 250, { immediate: false });
watch(userQuery, () => scheduleUserSearch());

function pickRecipient(user: Recipient) {
  recipient.value = user;
  userQuery.value = '';
  userHits.value = [];
}

const title = ref('');
const message = ref('');
const linkUrl = ref('');
const linkLabel = ref('');
const showLink = ref(false);
const confirmOpen = ref(false);
const isSending = ref(false);

// History
const broadcasts = ref<BroadcastItem[]>([]);

const audienceOptions = computed<AdminSegment<Audience>[]>(() => [
  { value: 'ALL', label: t('adminNotifications.send.audienceAll'), icon: mdiEarth },
  { value: 'PATRONS', label: t('adminNotifications.send.audiencePatrons'), icon: mdiHeartOutline },
  { value: 'USER', label: t('adminNotifications.send.audienceUser'), icon: mdiAccountOutline },
]);

const safePreviewLink = computed(() => {
  const raw = linkUrl.value.trim();
  return raw.startsWith('/') && !raw.startsWith('//') ? raw : null;
});

function audienceLabel(value: Audience): string {
  switch (value) {
    case 'PATRONS':
      return t('adminNotifications.send.audiencePatrons');
    case 'USER':
      return t('adminNotifications.send.audienceUser');
    default:
      return t('adminNotifications.send.audienceAll');
  }
}

function rowAudienceLabel(row: BroadcastItem): string {
  if (row.audience !== 'USER') return audienceLabel(row.audience);
  return row.targetUsername || t('adminNotifications.history.userFallback', { id: row.targetUserId ?? '?' });
}

function audienceTone(value: Audience): AdminTone {
  return value === 'ALL' ? 'brand' : value === 'PATRONS' ? 'violet' : 'neutral';
}

function statusTone(status: BroadcastItem['status']): AdminTone {
  switch (status) {
    case 'SENT':
      return 'success';
    case 'FAILED':
      return 'danger';
    case 'SENDING':
      return 'info';
    default:
      return 'warning';
  }
}

async function loadData() {
  isLoading.value = true;
  try {
    const res = await sdk.listAdminNotificationBroadcasts({ limit: 25 });
    broadcasts.value = res.items;
  } catch (err) {
    handleApiError('admin:notifications-load-failed', err);
  } finally {
    isLoading.value = false;
    loaded.value = true;
  }
}

function submitSend() {
  if (!title.value.trim() || !message.value.trim()) {
    useToastError(t('adminNotifications.send.missingFields'));
    return;
  }
  if (audience.value === 'USER' && !targetUserId.value) {
    useToastError(t('adminNotifications.send.missingUser'));
    return;
  }
  if (linkUrl.value.trim() && !safePreviewLink.value) {
    useToastError(t('adminNotifications.send.invalidLink'));
    return;
  }
  if (audience.value !== 'USER') {
    confirmOpen.value = true;
    return;
  }
  void doSend();
}

async function doSend() {
  confirmOpen.value = false;
  isSending.value = true;
  try {
    const created = await sdk.sendAdminNotificationBroadcast({
      kind: kind.value,
      audience: audience.value,
      targetUserId: audience.value === 'USER' ? targetUserId.value : null,
      title: title.value.trim(),
      message: message.value.trim(),
      linkUrl: linkUrl.value.trim() || null,
      linkLabel: linkLabel.value.trim() || null,
    });
    broadcasts.value = [created, ...broadcasts.value];
    title.value = '';
    message.value = '';
    linkUrl.value = '';
    linkLabel.value = '';
    showLink.value = false;
    useToastSuccess(t('adminNotifications.send.sentToast'));
  } catch (err) {
    handleApiError('admin:notifications-send-failed', err);
  } finally {
    isSending.value = false;
  }
}

onMounted(loadData);
defineExpose({ refresh: loadData });
</script>

<template>
  <div data-testid="admin-notifications" class="space-y-5">
    <section class="space-y-5">
        <div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
          <!-- Composer -->
          <form class="lg:col-span-7" data-testid="notifications-composer" @submit.prevent="submitSend">
            <AdminUiCard flush>
              <div class="space-y-4 p-4">
                <div>
                  <span class="nd-admin-label">{{ t('adminNotifications.send.audience') }}</span>
                  <AdminUiSegmented v-model="audience" :options="audienceOptions" testid-prefix="notifications-audience" />
                </div>

                <div v-if="audience === 'USER'" class="relative max-w-md">
                  <div
                    v-if="recipient"
                    data-testid="notifications-recipient"
                    class="flex items-center justify-between gap-2 rounded-md border border-hairline bg-surface-lift px-3 py-1.5 text-sm"
                  >
                    <span class="min-w-0 truncate">
                      <span class="font-medium text-ink">{{ recipient.name }}</span>
                      <span v-if="recipient.email" class="ml-1.5 text-ink-muted">{{ recipient.email }}</span>
                    </span>
                    <button
                      type="button"
                      :aria-label="t('common.close')"
                      class="inline-flex size-6 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-surface-hover hover:text-ink"
                      @click="recipient = null"
                    >
                      <UiBaseIcon :path="mdiClose" :size="14" w="w-3.5" h="h-3.5" />
                    </button>
                  </div>
                  <template v-else>
                    <UiBaseIcon
                      :path="mdiMagnify"
                      :size="15"
                      w="w-4"
                      h="h-4"
                      class="pointer-events-none absolute left-2.5 top-2 text-ink-muted"
                    />
                    <input
                      id="notif-target-user"
                      v-model="userQuery"
                      data-testid="notifications-user-search"
                      type="search"
                      autocomplete="off"
                      :placeholder="t('adminNotifications.send.findUser')"
                      class="nd-input !h-8 !pl-8 !text-sm"
                    />
                    <ul
                      v-if="userHits.length"
                      class="nd-menu absolute inset-x-0 top-full z-10 mt-1 max-h-64 overflow-y-auto"
                      data-testid="notifications-user-hits"
                    >
                      <li v-for="user in userHits" :key="user.id">
                        <button
                          type="button"
                          class="flex w-full flex-col rounded-md px-2.5 py-1.5 text-left hover:bg-surface-hover"
                          @click="pickRecipient(user)"
                        >
                          <span class="text-sm font-medium text-ink">{{ user.name || user.email }}</span>
                          <span class="text-xs text-ink-muted">{{ user.email }}</span>
                        </button>
                      </li>
                    </ul>
                  </template>
                </div>

                <div class="flex items-center justify-between gap-3 border-t border-hairline pt-4">
                  <span class="text-sm text-ink">{{ t('adminNotifications.send.pinned') }}</span>
                  <AdminUiSwitch
                    v-model="pinned"
                    data-testid="notifications-pinned"
                    :label="t('adminNotifications.send.pinned')"
                  />
                </div>
              </div>

              <div class="space-y-4 border-t border-hairline p-4">
                <div>
                  <label for="notif-title" class="nd-admin-label">{{ t('adminNotifications.send.title') }}</label>
                  <input
                    id="notif-title"
                    v-model="title"
                    type="text"
                    maxlength="160"
                    :placeholder="t('adminNotifications.send.placeholders.title')"
                    class="nd-input !h-8 !text-sm"
                  />
                </div>
                <div>
                  <div class="flex items-center justify-between">
                    <label for="notif-message" class="nd-admin-label">{{ t('adminNotifications.send.message') }}</label>
                    <span class="mb-1.5 text-xs tabular-nums text-ink-muted">{{ message.length }}/2000</span>
                  </div>
                  <textarea
                    id="notif-message"
                    v-model="message"
                    rows="4"
                    maxlength="2000"
                    :placeholder="t('adminNotifications.send.placeholders.message')"
                    class="nd-input resize-y !text-sm"
                  />
                </div>
              </div>

              <div class="border-t border-hairline p-4">
                <button
                  v-if="!showLink"
                  type="button"
                  data-testid="notifications-add-link"
                  class="inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:underline"
                  @click="showLink = true"
                >
                  <UiBaseIcon :path="mdiPlus" :size="15" w="w-4" h="h-4" />
                  {{ t('adminNotifications.send.addLink') }}
                </button>
                <div v-else class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label for="notif-link-url" class="nd-admin-label">{{ t('adminNotifications.send.linkUrl') }}</label>
                    <input
                      id="notif-link-url"
                      v-model="linkUrl"
                      type="text"
                      placeholder="/blog/…"
                      class="nd-input !h-8 font-mono !text-sm"
                    />
                  </div>
                  <div>
                    <label for="notif-link-label" class="nd-admin-label">{{ t('adminNotifications.send.linkLabel') }}</label>
                    <input
                      id="notif-link-label"
                      v-model="linkLabel"
                      type="text"
                      maxlength="80"
                      :placeholder="t('notifications.bell.openLink')"
                      class="nd-input !h-8 !text-sm"
                    />
                  </div>
                </div>
              </div>

              <div class="flex justify-end border-t border-hairline bg-surface/60 px-4 py-3">
                <button
                  type="submit"
                  data-testid="notifications-send"
                  :disabled="mounted && isSending"
                  class="nd-btn-accent !h-8 !text-sm"
                >
                  <span v-if="mounted && isSending" class="nd-spinner" />
                  <UiBaseIcon v-else :path="mdiSend" :size="14" w="w-3.5" h="h-3.5" />
                  <span>{{ isSending ? t('adminNotifications.send.sending') : t('adminNotifications.send.submit') }}</span>
                </button>
              </div>
            </AdminUiCard>
          </form>

          <!-- Bell preview -->
          <div class="lg:sticky lg:top-4 lg:col-span-5">
            <AdminUiCard :title="t('adminNotifications.send.preview')">
              <div class="overflow-hidden rounded-lg border border-hairline bg-background shadow-lg">
                <div class="flex items-center justify-between border-b border-hairline px-4 py-2.5">
                  <span class="text-xs font-semibold text-ink">{{ t('notifications.bell.label') }}</span>
                  <span class="text-xs text-ink-muted">{{ t('notifications.bell.markAllRead') }}</span>
                </div>
                <div class="flex items-start gap-3 border-l-2 border-brand bg-brand/5 px-4 py-3.5">
                  <span class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-brand/15 text-brand">
                    <UiBaseIcon
                      :path="kind === 'site-announcement' ? mdiBullhornOutline : mdiEmailOutline"
                      :size="16"
                      w="w-4"
                      h="h-4"
                    />
                  </span>
                  <div class="min-w-0 flex-1">
                    <div class="flex items-baseline justify-between gap-2">
                      <span class="text-sm font-semibold leading-snug" :class="title ? 'text-ink' : 'text-ink-muted'">
                        {{ title || t('adminNotifications.send.placeholders.title') }}
                      </span>
                      <span class="flex shrink-0 items-center gap-1 text-xs text-ink-muted">
                        <span class="size-1.5 rounded-full bg-brand" /> {{ t('common.justNow') }}
                      </span>
                    </div>
                    <p
                      class="mt-1 whitespace-pre-line break-words text-xs leading-relaxed"
                      :class="message ? 'text-ink-muted' : 'text-ink-muted'"
                    >
                      {{ message || t('adminNotifications.send.placeholders.message') }}
                    </p>
                    <span v-if="safePreviewLink" class="mt-2 inline-flex items-center gap-1 text-xs font-medium text-brand">
                      <span>{{ linkLabel || t('notifications.bell.openLink') }}</span>
                      <UiBaseIcon :path="mdiArrowRight" :size="13" w="w-3.5" h="h-3.5" />
                    </span>
                  </div>
                </div>
              </div>
            </AdminUiCard>
          </div>
        </div>

        <!-- Recent broadcasts -->
        <div class="space-y-2.5">
          <h2 class="text-sm font-semibold text-ink">{{ t('adminNotifications.history.title') }}</h2>
          <div v-if="!loaded || (isLoading && !broadcasts.length)" class="nd-admin-table-wrap">
            <div v-for="n in 4" :key="n" class="flex items-center gap-4 border-b border-hairline px-4 py-3 last:border-0">
              <span class="h-3 w-48 animate-pulse rounded bg-surface-lift" />
              <span class="h-3 w-20 animate-pulse rounded bg-surface-lift" />
              <span class="h-3 flex-1 animate-pulse rounded bg-surface-lift" />
            </div>
          </div>
          <div v-else-if="!broadcasts.length" class="nd-admin-table-wrap">
            <AdminUiEmpty :icon="mdiBellOutline" :text="t('adminNotifications.history.empty')" />
          </div>
          <div v-else class="nd-admin-table-wrap">
            <table class="nd-admin-table min-w-[720px]" data-testid="notifications-history">
              <thead>
                <tr>
                  <th>{{ t('adminNotifications.history.titleCol') }}</th>
                  <th>{{ t('adminNotifications.history.audience') }}</th>
                  <th>{{ t('adminNotifications.history.status') }}</th>
                  <th class="text-right">{{ t('adminNotifications.history.sent') }}</th>
                  <th class="text-right">{{ t('adminNotifications.history.date') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in broadcasts" :key="row.id" data-testid="notifications-history-row">
                  <td>
                    <div class="flex items-center gap-2">
                      <UiBaseIcon
                        :path="row.kind === 'site-announcement' ? mdiBullhornOutline : mdiEmailOutline"
                        :size="14"
                        w="w-3.5"
                        h="h-3.5"
                        class="shrink-0 text-ink-muted"
                      />
                      <span class="max-w-[22rem] truncate font-medium text-ink" :title="row.message">{{ row.title }}</span>
                    </div>
                    <div v-if="row.linkUrl" class="ml-5 max-w-[22rem] truncate font-mono text-xs text-ink-muted">
                      {{ row.linkUrl }}
                    </div>
                  </td>
                  <td>
                    <AdminUiBadge :tone="audienceTone(row.audience)">{{ rowAudienceLabel(row) }}</AdminUiBadge>
                  </td>
                  <td>
                    <AdminUiBadge :tone="statusTone(row.status)" dot :title="row.error ?? undefined">
                      {{ t(`adminNotifications.history.statuses.${row.status.toLowerCase()}`) }}
                    </AdminUiBadge>
                  </td>
                  <td class="whitespace-nowrap text-right tabular-nums text-ink-muted">
                    {{ formatNumber(row.sentCount) }} / {{ formatNumber(row.recipientCount) }}
                  </td>
                  <td class="whitespace-nowrap text-right text-xs tabular-nums text-ink-muted">
                    {{ formatDate(row.createdAt, 'dateTime') }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
    </section>

    <!-- Broadcast confirmation modal -->
    <CommonBaseModal
      :open="confirmOpen"
      labelledby="admin-notif-confirm-title"
      overlay-class="items-center justify-center bg-fixed-scrim/60 p-4"
      panel-class="w-full max-w-md overflow-hidden rounded-xl border border-hairline bg-background shadow-2xl"
      @close="confirmOpen = false"
    >
      <div class="flex items-center justify-between gap-3 border-b border-hairline px-5 py-4">
        <h3 id="admin-notif-confirm-title" class="text-base font-semibold text-ink">
          {{ t('adminNotifications.send.confirmTitle') }}
        </h3>
        <button
          type="button"
          :aria-label="t('common.close')"
          class="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-ink-muted transition hover:bg-surface-hover hover:text-ink"
          @click="confirmOpen = false"
        >
          <UiBaseIcon :path="mdiClose" :size="16" w="w-4" h="h-4" />
        </button>
      </div>
      <div class="px-5 py-4 text-sm text-ink-muted">
        {{ t('adminNotifications.send.confirmBody', { audience: audienceLabel(audience), title }) }}
      </div>
      <div class="flex justify-end gap-2 border-t border-hairline px-5 py-3">
        <button type="button" class="nd-btn !h-8 !text-sm" @click="confirmOpen = false">
          {{ t('common.cancel') }}
        </button>
        <button type="button" data-testid="notifications-confirm-send" class="nd-btn-accent !h-8 !text-sm" @click="doSend">
          {{ t('adminNotifications.send.confirmAction') }}
        </button>
      </div>
    </CommonBaseModal>
  </div>
</template>
