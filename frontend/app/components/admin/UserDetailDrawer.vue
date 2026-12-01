<script setup lang="ts">
import { mdiClose } from '@mdi/js';
import type {
  AdminAuditEntry,
  AdminUserDetail,
  AdminUserWithProviders as AdminUser,
  Tier,
} from '@brigadasos/nadeshiko-sdk';
import { auditActionKey, auditSummary } from './auditFormat';
import { handleApiError } from '~/utils/apiError';
import AdminUiBadge, { type AdminTone } from './ui/Badge.vue';

type Role = AdminUser['role'];

const props = defineProps<{ userId: number | null }>();
const emit = defineEmits<{ close: []; changed: [user: AdminUser]; deleted: [userId: number] }>();

const ROLES: Role[] = ['USER', 'PATREON', 'MOD', 'ADMIN'];
/** Ban lengths in days; 0 is permanent. */
const BAN_DAYS = [1, 7, 30, 0] as const;

const { t } = useI18n();
const { formatNumber, formatDate, formatRelativeTime } = useFormat();
const store = userStore();

const detail = ref<AdminUserDetail | null>(null);
const history = ref<AdminAuditEntry[]>([]);
const tiers = ref<Tier[]>([]);
const isLoading = ref(false);
const busy = ref<'role' | 'quota' | 'ban' | 'sessions' | 'delete' | null>(null);

const roleDraft = ref<Role>('USER');
const tierDraft = ref('');
const overrideDraft = ref<string | number>('');
const banReason = ref('');
const banDays = ref<(typeof BAN_DAYS)[number]>(0);
const confirm = ref<'sessions' | 'delete' | null>(null);

const user = computed(() => detail.value?.user ?? null);
const isSelf = computed(() => user.value != null && String(user.value.id) === store.userId);
const name = computed(() => user.value?.name || user.value?.email || '');

const banActive = computed(() => {
  const u = user.value;
  if (!u?.banned) return false;
  return !u.banExpires || new Date(u.banExpires).getTime() > Date.now();
});

const overrideValue = computed<number | null>(() => {
  // A number input's v-model hands back a number once typed into, and '' when cleared.
  const raw = String(overrideDraft.value ?? '').trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : Number.NaN;
});

const quotaDirty = computed(() => {
  const q = detail.value?.quota;
  if (!q) return false;
  return tierDraft.value !== (q.tierId ?? '') || overrideValue.value !== q.quotaOverride;
});

const quotaPercent = computed(() => {
  const q = detail.value?.quota;
  if (!q || q.monthlyQuotaLimit <= 0) return 0;
  return Math.min(100, Math.round((q.quotaUsed / q.monthlyQuotaLimit) * 100));
});

function roleTone(role: Role | undefined): AdminTone {
  if (role === 'ADMIN') return 'violet';
  if (role === 'MOD') return 'info';
  if (role === 'PATREON') return 'brand';
  return 'neutral';
}

function providerLabel(provider: string): string {
  if (provider === 'google' || provider === 'discord') return t(`accountSettings.dashboard.providers.${provider}`);
  if (provider === 'magic-link' || provider === 'credential') return t('accountSettings.dashboard.providers.email');
  return provider;
}

/** "Firefox · Windows" from a user agent; good enough to tell sessions apart. */
function deviceLabel(ua: string | null | undefined): string {
  if (!ua) return '—';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : null;
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad/.test(ua)
        ? 'iOS'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : null;
  return [browser, os].filter(Boolean).join(' · ') || ua.slice(0, 40);
}

function syncDrafts() {
  const d = detail.value;
  if (!d) return;
  roleDraft.value = d.user.role;
  tierDraft.value = d.quota.tierId ?? '';
  overrideDraft.value = d.quota.quotaOverride == null ? '' : String(d.quota.quotaOverride);
  banReason.value = '';
  banDays.value = 0;
}

let latest = 0;

/** The account's admin history; a failure leaves it empty rather than closing the drawer. */
async function loadHistory(id: number, request: number) {
  try {
    const result = await useNadeshikoSdk().listAdminAuditLog({ targetUserId: id, limit: 8 });
    if (request === latest) history.value = result.items ?? [];
  } catch (error) {
    handleApiError('admin:user-history-failed', error, { toastKey: false });
  }
}

async function load(id: number) {
  const request = ++latest;
  isLoading.value = true;
  try {
    const sdk = useNadeshikoSdk();
    const [result, tierList] = await Promise.all([
      sdk.getAdminUser(id),
      tiers.value.length ? Promise.resolve({ tiers: tiers.value }) : sdk.listTiers(),
    ]);
    if (request !== latest) return;
    detail.value = result;
    tiers.value = tierList.tiers ?? [];
    syncDrafts();
    void loadHistory(id, request);
  } catch (error) {
    if (request !== latest) return;
    handleApiError('admin:user-detail-failed', error, { toastKey: 'adminUsers.loadError' });
    emit('close');
  } finally {
    if (request === latest) isLoading.value = false;
  }
}

watch(
  () => props.userId,
  (id) => {
    detail.value = null;
    history.value = [];
    confirm.value = null;
    if (id != null) void load(id);
  },
  { immediate: true },
);

/** Runs one action; success shows in the drawer itself, so only failures are toasted. */
async function run(kind: NonNullable<typeof busy.value>, action: () => Promise<unknown>) {
  if (!user.value) return false;
  busy.value = kind;
  try {
    await action();
    return true;
  } catch (error) {
    handleApiError(`admin:user-${kind}-failed`, error, {
      toastKey: 'adminUsers.actionError',
      context: { 'user.id': String(user.value.id) },
    });
    return false;
  } finally {
    busy.value = null;
  }
}

async function reload() {
  if (!user.value) return;
  const id = user.value.id;
  await load(id);
  if (detail.value) emit('changed', detail.value.user);
}

async function saveRole() {
  const id = user.value?.id;
  if (id == null) return;
  const ok = await run(
    'role',
    () => useNadeshikoSdk().updateAdminUserRole({ userId: id, role: roleDraft.value }));
  if (ok) await reload();
}

async function saveQuota() {
  const id = user.value?.id;
  const q = detail.value?.quota;
  if (id == null || !q || Number.isNaN(overrideValue.value)) return;
  const body: { tierId?: string; quotaOverride?: number | null } = {};
  if (tierDraft.value && tierDraft.value !== (q.tierId ?? '')) body.tierId = tierDraft.value;
  if (overrideValue.value !== q.quotaOverride) body.quotaOverride = overrideValue.value;
  const ok = await run(
    'quota',
    // The spec's `nullable: true` (null clears the override) is lost in the SDK's 3.1 types; the API accepts null.
    () => useNadeshikoSdk().updateAdminUserQuota({ userId: id, ...(body as { tierId?: string; quotaOverride?: number }) }));
  if (ok) await reload();
}

async function ban() {
  const id = user.value?.id;
  if (id == null) return;
  const ok = await run(
    'ban',
    () =>
      useNadeshikoSdk().banUser({
        userId: id,
        banReason: banReason.value.trim(),
        ...(banDays.value ? { banExpiresIn: banDays.value * 86_400 } : {}),
      }));
  if (ok) await reload();
}

async function unban() {
  const id = user.value?.id;
  if (id == null) return;
  const ok = await run('ban', () => useNadeshikoSdk().unbanUser({ userId: id }));
  if (ok) await reload();
}

async function confirmAction() {
  const action = confirm.value;
  confirm.value = null;
  const id = user.value?.id;
  if (id == null) return;
  if (action === 'sessions') {
    const ok = await run('sessions', () => useNadeshikoSdk().revokeAdminUserSessions(id));
    if (ok) await reload();
  } else if (action === 'delete') {
    const ok = await run('delete', () => useNadeshikoSdk().deleteAdminUser(id));
    if (ok) emit('deleted', id);
  }
}
</script>

<template>
  <CommonBaseModal
    :open="userId != null"
    transition="nd-drawer"
    labelledby="admin-user-detail-title"
    overlay-class="items-stretch justify-end bg-fixed-scrim/60"
    panel-class="flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-hairline bg-background"
    data-testid="user-detail"
    @close="emit('close')"
  >
    <div class="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4">
      <div v-if="user" class="min-w-0 space-y-1.5">
        <div class="flex flex-wrap gap-1.5">
          <AdminUiBadge :tone="roleTone(user.role)">{{ t(`accountSettings.dashboard.roles.${user.role}`) }}</AdminUiBadge>
          <AdminUiBadge :tone="banActive ? 'danger' : 'success'" dot>
            {{ t(`accountSettings.dashboard.status.${banActive ? 'banned' : 'active'}`) }}
          </AdminUiBadge>
          <AdminUiBadge v-if="user.isPatron" tone="brand">Patreon</AdminUiBadge>
        </div>
        <h2 id="admin-user-detail-title" class="truncate text-base font-semibold leading-snug text-ink">
          {{ user.name || '—' }}
        </h2>
        <p class="break-all text-xs text-ink-muted">{{ user.email }}</p>
      </div>
      <div v-else class="h-12 w-48 animate-pulse rounded bg-surface-lift" />
      <button
        type="button"
        :aria-label="t('adminLayout.close')"
        class="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-ink-muted transition hover:bg-surface-hover hover:text-ink"
        @click="emit('close')"
      >
        <UiBaseIcon :path="mdiClose" :size="16" />
      </button>
    </div>

    <div v-if="isLoading && !detail" role="status" class="space-y-3 px-5 py-4">
      <span v-for="n in 8" :key="n" class="block h-3 animate-pulse rounded bg-surface-lift" />
    </div>

    <template v-else-if="detail && user">
      <dl class="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2.5 px-5 py-4 text-sm">
        <dt class="text-ink-muted">ID</dt>
        <dd class="font-mono text-xs text-ink">{{ user.id }}</dd>
        <dt class="text-ink-muted">{{ t('accountSettings.dashboard.table.registered') }}</dt>
        <dd class="tabular-nums text-ink">
          {{ formatDate(user.createdAt) }}
          <span v-if="detail.signupCountry" class="ml-1 text-xs text-ink-muted">{{ detail.signupCountry }}</span>
        </dd>
        <dt class="text-ink-muted">{{ t('adminUsers.lastSeen') }}</dt>
        <dd class="tabular-nums text-ink">
          {{ user.lastSeenAt ? formatRelativeTime(user.lastSeenAt) : '—' }}
          <span v-if="detail.lastSeenCountry" class="ml-1 text-xs text-ink-muted">{{ detail.lastSeenCountry }}</span>
        </dd>
        <dt class="text-ink-muted">{{ t('adminUsers.emailVerified') }}</dt>
        <dd class="text-ink">{{ user.emailVerified ? t('adminUsers.yes') : t('adminUsers.no') }}</dd>
        <dt class="text-ink-muted">{{ t('accountSettings.dashboard.table.providers') }}</dt>
        <dd class="flex flex-wrap gap-1">
          <AdminUiBadge v-for="p in user.providers.length ? user.providers : ['credential']" :key="p">
            {{ providerLabel(p) }}
          </AdminUiBadge>
        </dd>
        <template v-if="detail.patreon">
          <dt class="text-ink-muted">Patreon</dt>
          <dd class="text-ink">
            {{ detail.patreon.patronStatus ?? '—' }}
            <span v-if="detail.patreon.entitledAmountCents" class="text-ink-muted">
              · ${{ (detail.patreon.entitledAmountCents / 100).toFixed(2) }}
            </span>
            <span class="block text-xs text-ink-muted">{{ formatRelativeTime(detail.patreon.membershipCheckedAt) }}</span>
          </dd>
        </template>
        <template v-if="detail.trackers.length">
          <dt class="text-ink-muted">{{ t('adminUsers.trackers') }}</dt>
          <dd class="text-ink">
            <span v-for="tr in detail.trackers" :key="tr.provider" class="block">
              {{ tr.provider }}<span v-if="tr.username" class="text-ink-muted"> · {{ tr.username }}</span>
            </span>
          </dd>
        </template>
        <dt class="text-ink-muted">{{ t('adminUsers.activity') }}</dt>
        <dd class="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-ink-muted" data-testid="user-detail-counts">
          <span v-for="(value, key) in detail.counts" :key="key">
            {{ t(`adminUsers.counts.${key}`) }} <span class="tabular-nums text-ink">{{ formatNumber(value) }}</span>
          </span>
        </dd>
      </dl>

      <!-- Role -->
      <section class="space-y-2 border-t border-hairline px-5 py-4">
        <h3 class="text-sm font-semibold text-ink">{{ t('accountSettings.dashboard.table.role') }}</h3>
        <div class="flex gap-2">
          <select v-model="roleDraft" data-testid="user-role" :disabled="isSelf" class="nd-select !h-8 flex-1 !text-sm">
            <option v-for="r in ROLES" :key="r" :value="r">{{ t(`accountSettings.dashboard.roles.${r}`) }}</option>
          </select>
          <button
            type="button"
            data-testid="user-role-save"
            :disabled="isSelf || roleDraft === user.role || busy !== null"
            class="nd-btn-accent !h-8 !text-sm"
            @click="saveRole"
          >
            <span v-if="busy === 'role'" class="nd-spinner" />
            {{ t('adminUsers.save') }}
          </button>
        </div>
      </section>

      <!-- API quota -->
      <section class="space-y-3 border-t border-hairline px-5 py-4" data-testid="user-quota">
        <div class="flex items-baseline justify-between gap-2">
          <h3 class="text-sm font-semibold text-ink">{{ t('adminUsers.quota') }}</h3>
          <span class="text-xs tabular-nums text-ink-muted">
            {{ formatNumber(detail.quota.quotaUsed) }} / {{ formatNumber(detail.quota.monthlyQuotaLimit) }}
            · {{ t(`adminPatreon.quotaSource.${detail.quota.quotaSource}`) }}
          </span>
        </div>
        <div class="h-1.5 overflow-hidden rounded-full bg-surface-lift">
          <div
            class="h-full rounded-full"
            :class="quotaPercent >= 90 ? 'bg-red-500' : 'bg-brand'"
            :style="{ width: `${quotaPercent}%` }"
          />
        </div>
        <div class="grid grid-cols-2 gap-2">
          <label class="space-y-1 text-xs text-ink-muted">
            <span>{{ t('adminUsers.tier') }}</span>
            <select v-model="tierDraft" data-testid="user-tier" class="nd-select !h-8 w-full !text-sm">
              <option v-if="!detail.quota.tierId" value="">—</option>
              <option v-for="tier in tiers" :key="tier.id" :value="tier.id">
                {{ tier.displayName }} · {{ formatNumber(tier.monthlyQuotaLimit) }}
              </option>
            </select>
          </label>
          <label class="space-y-1 text-xs text-ink-muted">
            <span>{{ t('adminUsers.override') }}</span>
            <input
              v-model="overrideDraft"
              data-testid="user-override"
              type="number"
              min="0"
              step="1000"
              inputmode="numeric"
              placeholder="—"
              class="nd-input !h-8 w-full !text-sm"
            />
          </label>
        </div>
        <button
          type="button"
          data-testid="user-quota-save"
          :disabled="!quotaDirty || Number.isNaN(overrideValue) || busy !== null"
          class="nd-btn-accent !h-8 !text-sm"
          @click="saveQuota"
        >
          <span v-if="busy === 'quota'" class="nd-spinner" />
          {{ t('adminUsers.save') }}
        </button>
      </section>

      <!-- Sessions -->
      <section class="space-y-2 border-t border-hairline px-5 py-4">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-sm font-semibold text-ink">
            {{ t('adminUsers.sessions') }}
            <span class="tabular-nums text-ink-muted">{{ detail.sessions.length }}</span>
          </h3>
          <button
            v-if="detail.sessions.length"
            type="button"
            data-testid="user-signout"
            :disabled="busy !== null"
            class="nd-btn !h-7 !text-xs"
            @click="confirm = 'sessions'"
          >
            {{ t('adminUsers.signOutAll') }}
          </button>
        </div>
        <ul v-if="detail.sessions.length" class="divide-y divide-hairline text-sm" data-testid="user-sessions">
          <li v-for="s in detail.sessions" :key="s.id" class="flex items-center justify-between gap-2 py-1.5">
            <span class="min-w-0 truncate text-ink" :title="s.userAgent ?? ''">
              {{ deviceLabel(s.userAgent) }}
              <span v-if="s.country" class="text-xs text-ink-muted">· {{ s.country }}</span>
              <AdminUiBadge v-if="s.impersonated" tone="warning" class="ml-1">{{
                t('accountSettings.dashboard.actions.impersonate')
              }}</AdminUiBadge>
            </span>
            <span class="shrink-0 text-xs tabular-nums text-ink-muted">{{ formatRelativeTime(s.updatedAt) }}</span>
          </li>
        </ul>
      </section>

      <!-- Ban -->
      <section class="space-y-2 border-t border-hairline px-5 py-4" data-testid="user-ban">
        <h3 class="text-sm font-semibold text-ink">{{ t('accountSettings.dashboard.actions.ban') }}</h3>
        <template v-if="banActive">
          <p class="text-sm text-ink">
            {{ user.banReason || '—' }}
            <span class="block text-xs text-ink-muted">
              {{ user.banExpires ? formatDate(user.banExpires, 'dateTime') : t('adminUsers.banDays.0') }}
            </span>
          </p>
          <button
            type="button"
            data-testid="user-unban"
            :disabled="busy !== null"
            class="nd-btn !h-8 !text-sm"
            @click="unban"
          >
            {{ t('accountSettings.dashboard.actions.unban') }}
          </button>
        </template>
        <template v-else>
          <input
            v-model="banReason"
            data-testid="user-ban-reason"
            type="text"
            maxlength="200"
            :placeholder="t('adminUsers.banReason')"
            :disabled="isSelf"
            class="nd-input !h-8 w-full !text-sm"
          />
          <div class="flex gap-2">
            <select v-model.number="banDays" data-testid="user-ban-days" :disabled="isSelf" class="nd-select !h-8 flex-1 !text-sm">
              <option v-for="d in BAN_DAYS" :key="d" :value="d">{{ t(`adminUsers.banDays.${d}`) }}</option>
            </select>
            <button
              type="button"
              data-testid="user-ban-submit"
              :disabled="isSelf || busy !== null"
              class="nd-btn !h-8 !bg-red-600 !text-sm !text-on-accent hover:!bg-red-500"
              @click="ban"
            >
              <span v-if="busy === 'ban'" class="nd-spinner" />
              {{ t('accountSettings.dashboard.actions.ban') }}
            </button>
          </div>
        </template>
      </section>

      <!-- Admin history -->
      <section v-if="history.length" class="space-y-2 border-t border-hairline px-5 py-4" data-testid="user-history">
        <h3 class="text-sm font-semibold text-ink">{{ t('adminAudit.title') }}</h3>
        <ul class="space-y-1.5 text-sm">
          <li v-for="entry in history" :key="entry.id" class="flex items-baseline justify-between gap-2">
            <span class="min-w-0 truncate text-ink">
              {{ t(auditActionKey(entry.action)) }}
              <span class="text-xs text-ink-muted">{{ auditSummary(entry, t, formatNumber) }}</span>
            </span>
            <span class="shrink-0 text-xs tabular-nums text-ink-muted" :title="entry.actorName ?? ''">
              {{ formatRelativeTime(entry.createdAt) }}
            </span>
          </li>
        </ul>
      </section>

      <!-- Delete -->
      <section class="border-t border-hairline px-5 py-4">
        <button
          type="button"
          data-testid="user-delete"
          :disabled="isSelf || user.role === 'ADMIN' || busy !== null"
          class="text-sm font-medium text-red-400 hover:underline disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:no-underline"
          @click="confirm = 'delete'"
        >
          {{ t('adminUsers.delete') }}
        </button>
      </section>
    </template>

    <CommonConfirmModal
      :visible="confirm !== null"
      :title="t(confirm === 'delete' ? 'adminUsers.confirmDelete' : 'adminUsers.confirmSignOut', { name })"
      :description="confirm === 'delete' ? t('adminUsers.confirmDeleteBody') : ''"
      :confirm-label="confirm === 'delete' ? t('adminUsers.delete') : t('adminUsers.signOutAll')"
      z-index-class="z-[70]"
      @confirm="confirmAction"
      @cancel="confirm = null"
    />
  </CommonBaseModal>
</template>
