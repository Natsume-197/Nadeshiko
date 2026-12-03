<script setup lang="ts">
import { mdiDeleteOutline, mdiPlus, mdiRefresh } from '@mdi/js';
import type { Poll } from '@brigadasos/nadeshiko-sdk';
import { handleApiError } from '~/utils/apiError';
import { pollClosingLabel, pollPercent } from '~/utils/polls';
import AdminUiBadge from './ui/Badge.vue';
import AdminUiCard from './ui/Card.vue';
import AdminUiPageHeader from './ui/PageHeader.vue';

/** Admin side of polls (task 60): create a poll, see every poll with its counts, close one early, or delete it. */
const { t, locale } = useI18n();

const MIN_OPTIONS = 2;
const MAX_OPTIONS = 6;

const polls = ref<Poll[]>([]);
const total = ref(0);
const loading = ref(false);
const saving = ref(false);

const draft = reactive({
  question: '',
  options: ['', ''] as string[],
  multiple: false,
  audience: 'ALL' as 'ALL' | 'PATRONS',
  closesAt: '',
});

const filledOptions = computed(() => draft.options.map((option) => option.trim()).filter(Boolean));
const canCreate = computed(
  () => draft.question.trim().length > 0 && filledOptions.value.length >= MIN_OPTIONS && !saving.value,
);

async function load() {
  loading.value = true;
  try {
    const response = await $fetch<{ items: Poll[]; total: number }>('/v1/admin/polls', { query: { take: 100 } });
    polls.value = response.items;
    total.value = response.total;
  } catch (error) {
    handleApiError('admin.polls.list', error);
  } finally {
    loading.value = false;
  }
}

function resetDraft() {
  draft.question = '';
  draft.options = ['', ''];
  draft.multiple = false;
  draft.audience = 'ALL';
  draft.closesAt = '';
}

async function create() {
  if (!canCreate.value) return;
  saving.value = true;
  try {
    const created = await $fetch<Poll>('/v1/admin/polls', {
      method: 'POST',
      body: {
        question: draft.question.trim(),
        options: filledOptions.value,
        multiple: draft.multiple,
        audience: draft.audience,
        closesAt: draft.closesAt ? new Date(draft.closesAt).toISOString() : null,
      },
    });
    polls.value = [created, ...polls.value];
    total.value += 1;
    resetDraft();
  } catch (error) {
    handleApiError('admin.polls.create', error);
  } finally {
    saving.value = false;
  }
}

async function closeNow(poll: Poll) {
  try {
    const updated = await $fetch<Poll>(`/v1/admin/polls/${poll.id}`, { method: 'PATCH', body: { closeNow: true } });
    polls.value = polls.value.map((item) => (item.id === poll.id ? updated : item));
  } catch (error) {
    handleApiError('admin.polls.close', error);
  }
}

async function remove(poll: Poll) {
  if (!window.confirm(t('polls.admin.deleteConfirm'))) return;
  try {
    await $fetch(`/v1/admin/polls/${poll.id}`, { method: 'DELETE' });
    polls.value = polls.value.filter((item) => item.id !== poll.id);
    total.value -= 1;
  } catch (error) {
    handleApiError('admin.polls.delete', error);
  }
}

onMounted(load);
</script>

<template>
  <div class="flex flex-col gap-5">
    <AdminUiPageHeader :title="t('polls.admin.title')" :count="total">
      <template #actions>
        <button type="button" class="nd-btn !h-8 !text-sm" :disabled="loading" @click="load">
          <UiBaseIcon :path="mdiRefresh" w="w-4" h="h-4" size="16" />
        </button>
      </template>
    </AdminUiPageHeader>

    <AdminUiCard :title="t('polls.admin.new')">
      <form class="flex flex-col gap-3" @submit.prevent="create">
        <label class="flex flex-col gap-1 text-sm">
          <span class="text-ink-muted">{{ t('polls.admin.question') }}</span>
          <input v-model="draft.question" class="nd-input" maxlength="200" required />
        </label>

        <div class="flex flex-col gap-2 text-sm">
          <span class="text-ink-muted">{{ t('polls.admin.options') }}</span>
          <div v-for="(_, index) in draft.options" :key="index" class="flex gap-2">
            <input
              v-model="draft.options[index]"
              class="nd-input flex-1"
              maxlength="120"
              :aria-label="t('polls.admin.option', { n: index + 1 })"
            />
            <button
              v-if="draft.options.length > MIN_OPTIONS"
              type="button"
              class="nd-btn !h-9"
              :aria-label="t('polls.admin.removeOption')"
              @click="draft.options.splice(index, 1)"
            >
              <UiBaseIcon :path="mdiDeleteOutline" w="w-4" h="h-4" size="16" />
            </button>
          </div>
          <button
            v-if="draft.options.length < MAX_OPTIONS"
            type="button"
            class="nd-btn !h-8 self-start !text-sm"
            @click="draft.options.push('')"
          >
            <UiBaseIcon :path="mdiPlus" w="w-4" h="h-4" size="16" />
            {{ t('polls.admin.addOption') }}
          </button>
        </div>

        <div class="flex flex-wrap items-end gap-4 text-sm">
          <label class="inline-flex items-center gap-2">
            <input v-model="draft.multiple" type="checkbox" />
            {{ t('polls.admin.multiple') }}
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-ink-muted">{{ t('polls.admin.audience') }}</span>
            <select v-model="draft.audience" class="nd-input">
              <option value="ALL">{{ t('polls.admin.audienceAll') }}</option>
              <option value="PATRONS">{{ t('polls.patrons') }}</option>
            </select>
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-ink-muted">{{ t('polls.admin.closesAt') }}</span>
            <input v-model="draft.closesAt" type="datetime-local" class="nd-input" />
          </label>
        </div>

        <button
          type="submit"
          class="inline-flex h-9 items-center self-start rounded-lg bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-hover disabled:opacity-50"
          :disabled="!canCreate"
        >
          {{ t('polls.admin.create') }}
        </button>
      </form>
    </AdminUiCard>

    <p v-if="!loading && polls.length === 0" class="text-sm text-ink-faint">{{ t('polls.admin.empty') }}</p>

    <AdminUiCard v-for="poll in polls" :key="poll.id">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <p class="font-semibold text-ink">{{ poll.question }}</p>
          <div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            <AdminUiBadge :tone="poll.isOpen ? 'success' : 'neutral'" dot>
              {{ poll.isOpen ? t('polls.open') : t('polls.closed') }}
            </AdminUiBadge>
            <AdminUiBadge v-if="poll.audience === 'PATRONS'" tone="warning">{{ t('polls.patrons') }}</AdminUiBadge>
            <AdminUiBadge v-if="poll.multiple" tone="info">{{ t('polls.admin.multiple') }}</AdminUiBadge>
            <span>{{ t('polls.votes', { n: poll.voterCount }, poll.voterCount) }}</span>
            <span v-if="poll.isOpen && pollClosingLabel(poll, t, locale)">{{ pollClosingLabel(poll, t, locale) }}</span>
          </div>
        </div>
        <div class="flex gap-2">
          <button v-if="poll.isOpen" type="button" class="nd-btn !h-8 !text-sm" @click="closeNow(poll)">
            {{ t('polls.admin.closeNow') }}
          </button>
          <button
            type="button"
            class="nd-btn !h-8 !text-sm"
            :aria-label="t('polls.admin.delete')"
            @click="remove(poll)"
          >
            <UiBaseIcon :path="mdiDeleteOutline" w="w-4" h="h-4" size="16" />
          </button>
        </div>
      </div>
      <ul class="mt-3 flex flex-col gap-1.5 text-sm">
        <li v-for="option in poll.options" :key="option.id" class="flex items-center gap-3">
          <span class="w-40 shrink-0 truncate text-ink sm:w-56">{{ option.label }}</span>
          <div class="h-2 flex-1 overflow-hidden rounded bg-surface-lift">
            <div class="h-full bg-brand/60" :style="{ width: `${pollPercent(option.voteCount, poll.voterCount)}%` }" />
          </div>
          <span class="w-20 shrink-0 text-right tabular-nums text-ink-muted">
            {{ option.voteCount ?? 0 }} · {{ pollPercent(option.voteCount, poll.voterCount) }}%
          </span>
        </li>
      </ul>
    </AdminUiCard>
  </div>
</template>
