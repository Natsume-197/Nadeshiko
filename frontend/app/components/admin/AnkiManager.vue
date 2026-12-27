<script setup lang="ts">
import { mdiCardsOutline, mdiPauseOctagonOutline, mdiPlay, mdiRefresh } from '@mdi/js';
import type { AnkiHold } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { handleApiError } from '~/utils/apiError';
import AdminUiBadge from './ui/Badge.vue';
import AdminUiCard from './ui/Card.vue';
import AdminUiEmpty from './ui/Empty.vue';
import AdminUiPageHeader from './ui/PageHeader.vue';
import AdminUiStatStrip, { type AdminStat } from './ui/StatStrip.vue';

/** The switch for what goes into the Ankis of all the readers, for the day something goes wrong. */
const API = '/v1/admin/anki';
const WHAT = ['kept', 'told', 'late', 'before', 'connect'] as const;

const { t } = useI18n();
const { formatNumber, formatRelativeTime } = useFormat();
const { refresh: refreshOverview } = useAdminOverview();

const state = ref<AnkiHold | null>(null);
const failed = ref(false);
const busy = ref(false);
const isAsking = ref(false);

async function load() {
  busy.value = true;
  try {
    state.value = await $fetch<AnkiHold>(API);
    failed.value = false;
  } catch (error) {
    failed.value = state.value === null;
    handleApiError('admin:anki-load-failed', error, { toastKey: 'adminAnki.loadError' });
  } finally {
    busy.value = false;
  }
}

async function turn(onHold: boolean) {
  isAsking.value = false;
  busy.value = true;
  try {
    state.value = await $fetch<AnkiHold>(API, { method: 'PUT', body: { onHold } });
    void refreshOverview();
  } catch (error) {
    handleApiError('admin:anki-switch-failed', error, { toastKey: 'adminAnki.saveError' });
    // The answer may be all that got lost: what they see has to be how it is.
    await load();
  } finally {
    busy.value = false;
  }
}

const when = (at: number) => formatRelativeTime(at, { inSentence: true });
const about = computed(() => {
  if (!state.value) return [];
  const { onHold, since, by, lastAt } = state.value;
  const how = !onHold
    ? t('adminAnki.onAbout')
    : t(by ? 'adminAnki.offBy' : 'adminAnki.offSince', { name: by, when: when(since ?? Date.now()) });
  return [how, ...(lastAt ? [t('adminAnki.last', { when: when(lastAt) })] : [])];
});
const stats = computed<AdminStat[]>(() =>
  (['answers', 'notes', 'readers'] as const).map((id) => ({
    id,
    label: t(`adminAnki.${id}`),
    value: state.value ? formatNumber(state.value[id]) : null,
    sub: t('adminAnki.waiting'),
    testid: `admin-anki-${id}`,
  })),
);

onMounted(load);
</script>

<template>
  <div class="space-y-5" data-testid="admin-anki">
    <AdminUiPageHeader :title="t('adminAnki.title')">
      <template v-if="state" #meta>
        <AdminUiBadge :tone="state.onHold ? 'danger' : 'success'" dot data-testid="admin-anki-state">
          {{ t(state.onHold ? 'adminAnki.stopped' : 'adminAnki.working') }}
        </AdminUiBadge>
      </template>
      <template #actions>
        <button type="button" class="nd-btn !h-8 !text-sm" :disabled="busy" data-testid="admin-anki-reload" @click="load">
          <UiBaseIcon :path="mdiRefresh" :size="15" w="w-4" h="h-4" />
          <span>{{ t('adminLayout.reload') }}</span>
        </button>
      </template>
    </AdminUiPageHeader>

    <AdminUiCard v-if="failed" flush>
      <AdminUiEmpty :icon="mdiCardsOutline" :text="t('adminAnki.loadError')" />
    </AdminUiCard>
    <template v-else>
      <AdminUiCard>
        <div v-if="state" class="flex flex-wrap items-center justify-between gap-x-6 gap-y-4" aria-live="polite">
          <div class="min-w-0 flex-1 basis-80">
            <h2 class="text-lg font-semibold text-ink" data-testid="admin-anki-title">
              {{ t(state.onHold ? 'adminAnki.off' : 'adminAnki.on') }}
            </h2>
            <p v-for="line in about" :key="line" class="mt-1 text-sm text-ink-muted">{{ line }}</p>
          </div>
          <button
            type="button"
            class="inline-flex h-11 shrink-0 items-center gap-2 rounded-lg px-5 text-sm font-semibold text-on-accent disabled:opacity-60"
            :class="state.onHold ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-red-600 hover:bg-red-500'"
            :disabled="busy"
            data-testid="admin-anki-switch"
            @click="isAsking = true"
          >
            <UiBaseIcon :path="state.onHold ? mdiPlay : mdiPauseOctagonOutline" :size="18" w="w-[18px]" h="h-[18px]" />
            {{ t(state.onHold ? 'adminAnki.resume' : 'adminAnki.stop') }}
          </button>
        </div>
        <div v-else class="h-14 animate-pulse rounded bg-surface-lift" />
      </AdminUiCard>

      <AdminUiStatStrip :stats="stats" />
    </template>

    <AdminUiCard :title="t('adminAnki.what.title')">
      <ul class="max-w-3xl list-disc space-y-2 ps-5 text-sm leading-relaxed text-ink-muted">
        <li v-for="line in WHAT" :key="line">{{ t(`adminAnki.what.${line}`) }}</li>
      </ul>
    </AdminUiCard>

    <CommonConfirmModal
      v-if="state"
      :visible="isAsking"
      :title="t(state.onHold ? 'adminAnki.resumeTitle' : 'adminAnki.stopTitle')"
      :description="t(state.onHold ? 'adminAnki.resumeAbout' : 'adminAnki.stopAbout')"
      :confirm-label="t(state.onHold ? 'adminAnki.resume' : 'adminAnki.stopYes')"
      :confirm-class="state.onHold ? 'bg-emerald-600 text-on-accent hover:bg-emerald-500' : undefined"
      @confirm="turn(!state.onHold)"
      @cancel="isAsking = false"
    />
  </div>
</template>
