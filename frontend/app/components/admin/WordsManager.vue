<script setup lang="ts">
import { mdiChevronRight, mdiClose, mdiIdeogramCjk, mdiLockOutline, mdiMagnify, mdiPlay } from '@mdi/js';
import type { ModelTitle } from '~/utils/saidWords';
import Tick from '../study/cards/Tick.vue';
import ModelCover from './ModelCover.vue';
import ModelProblem from './ModelProblem.vue';
import ModelRun from './ModelRun.vue';
import ModelTitleState from './ModelTitleState.vue';
import ModelVersions from './ModelVersions.vue';
import AdminUiEmpty from './ui/Empty.vue';
import AdminUiPageHeader from './ui/PageHeader.vue';
import AdminUiSegmented from './ui/Segmented.vue';
import AdminUiTabs from './ui/Tabs.vue';

/** The word that is said in each place of the sentences, as our model reads it: what it changed in each title, how each version
 * of it does, and where it is told to read all of them or some. */
const { t } = useI18n();
const { formatNumber } = useFormat();
const { timeOf, costOf } = useModelCost();
const localePath = useLocalePath();
const router = useRouter();
const route = useRoute();
const { state, titles, run, failed, isRunning, isConnected, isStopping, load, start, stop } = useModelTitles();

const tab = computed({
  get: () => (route.query.tab === 'versions' ? 'versions' : 'titles'),
  set: (value: 'titles' | 'versions') => void router.replace({ query: value === 'versions' ? { tab: value } : {} }),
});
const tabs = computed(() =>
  (['titles', 'versions'] as const).map((value) => ({
    value,
    label: t(`adminWords.${value}`),
    count: value === 'titles' && state.value ? formatNumber(titles.value.length) : null,
  })),
);

type Show = 'all' | 'left' | 'read';
const show = ref<Show>('all');
const isIn: Record<Show, (title: ModelTitle) => boolean> = {
  all: () => true,
  left: ({ state: at }) => at !== 'read',
  read: ({ state: at }) => at === 'read',
};
const shows = computed(() =>
  (['all', 'left', 'read'] as const).map((value) => ({
    value,
    label: t(`adminWords.show.${value}`),
    count: value === 'all' ? null : formatNumber(titles.value.filter(isIn[value]).length),
  })),
);
const query = ref('');
const shown = computed(() => {
  const q = query.value.trim().toLowerCase();
  return titles.value.filter(
    (title) => isIn[show.value](title) && (title.title.toLowerCase().includes(q) || title.japanese.includes(q)),
  );
});

/** One that is in the queue is there already. */
const canPick = ({ state: at }: ModelTitle) => at !== 'waiting' && at !== 'reading';
const sentencesOf = (some: readonly ModelTitle[]) => some.reduce((sum, { sentences }) => sum + sentences, 0);

const pickedIds = ref(new Set<string>());
const picked = computed(() => titles.value.filter((title) => pickedIds.value.has(title.publicId) && canPick(title)));
const pickable = computed(() => shown.value.filter(canPick));
const isWhole = computed(() => pickable.value.length > 0 && pickable.value.every(({ publicId }) => pickedIds.value.has(publicId)));
const isSome = computed(() => pickable.value.some(({ publicId }) => pickedIds.value.has(publicId)));

/** With Shift, all the ones from the last that was picked. */
let lastPicked: string | null = null;
let isRange = false;
function pick(title: ModelTitle, on: boolean) {
  const from = isRange ? shown.value.findIndex(({ publicId }) => publicId === lastPicked) : -1;
  const to = shown.value.indexOf(title);
  const some = from < 0 ? [title] : shown.value.slice(Math.min(from, to), Math.max(from, to) + 1);
  pickAll(some, on);
  lastPicked = title.publicId;
  isRange = false;
}
function pickAll(some: readonly ModelTitle[], on: boolean) {
  const next = new Set(pickedIds.value);
  for (const title of some) {
    if (on && canPick(title)) next.add(title.publicId);
    else next.delete(title.publicId);
  }
  pickedIds.value = next;
}
function runPicked() {
  void start(picked.value.map(({ publicId }) => publicId));
  pickedIds.value = new Set();
}

/** All that is left to read. When nothing is, all of them again. */
const all = computed(() => {
  const left = titles.value.filter((title) => title.state !== 'read');
  return left.length > 0 ? left.filter(canPick) : titles.value;
});
const isAgain = computed(() => all.value.length > 0 && all.value[0]?.state === 'read');
const isAsking = ref(false);
function runAll() {
  isAsking.value = false;
  void start(all.value.map(({ publicId }) => publicId));
}

const reading = computed(() => titles.value.find((title) => title.state === 'reading') ?? null);
const pathOf = ({ publicId }: ModelTitle) => localePath(`/admin/words/${publicId}`);
const aboutOf = (some: readonly ModelTitle[]) => {
  const sentences = sentencesOf(some);
  return { time: timeOf(sentences), cost: costOf(sentences) };
};
</script>

<template>
  <div class="space-y-5" data-testid="admin-words">
    <AdminUiPageHeader :title="t('adminWords.title')">
      <template #actions>
        <button type="button" class="nd-btn-accent" :disabled="!isConnected || all.length === 0" data-testid="models-run-all" @click="isAsking = true">
          <UiBaseIcon :path="state && !isConnected ? mdiLockOutline : mdiPlay" :size="18" w="w-[18px]" h="h-[18px]" />{{ t('adminWords.runAll') }}
        </button>
      </template>
    </AdminUiPageHeader>

    <ModelProblem v-if="state?.problem" :problem="state.problem" :is-running="isRunning" />

    <AdminUiTabs v-model="tab" :tabs="tabs" testid-prefix="models-tab" />

    <ModelVersions v-if="tab === 'versions' && state" :versions="state.versions" :decided="state.decided" />

    <div v-if="tab === 'titles'" class="flex flex-wrap items-center justify-between gap-3">
      <AdminUiSegmented v-model="show" :options="shows" testid-prefix="models-show" />
      <div class="relative w-full sm:w-72">
        <UiBaseIcon :path="mdiMagnify" :size="15" w="w-4" h="h-4" class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted" />
        <input v-model="query" type="search" class="nd-input !h-8 !pl-8 !text-sm" :placeholder="t('adminWords.search')" :aria-label="t('adminWords.search')" data-testid="models-search" />
      </div>
    </div>

    <div v-if="tab === 'titles' || !state" class="nd-admin-table-wrap relative">
      <AdminUiEmpty v-if="failed" :icon="mdiIdeogramCjk" tone="danger" :text="t('adminWords.error')">
        <button type="button" class="nd-btn !h-8 !text-sm" data-testid="models-retry" @click="load">{{ t('adminWords.retry') }}</button>
      </AdminUiEmpty>
      <div v-else-if="!state" role="status" :aria-label="t('study.loading')">
        <div v-for="n in 8" :key="n" class="flex items-center gap-4 border-b border-hairline py-3 pe-4 ps-12 last:border-0">
          <span class="h-14 w-10 shrink-0 animate-pulse rounded bg-surface-lift" />
          <span class="h-3 w-48 animate-pulse rounded bg-surface-lift" />
        </div>
      </div>
      <AdminUiEmpty v-else-if="shown.length === 0" :icon="mdiIdeogramCjk" :text="t('adminWords.empty')" />
      <table v-else class="nd-admin-table">
        <thead>
          <tr>
            <th class="!p-0">
              <Tick :checked="isWhole" :some="isSome && !isWhole" :label="t('adminWords.pickAll')" test-id="models-pick-all" @pick="pickAll(shown, $event)" />
            </th>
            <th class="w-full !ps-0">{{ t('adminWords.name') }}</th>
            <th class="!hidden !text-right sm:!table-cell">{{ t('adminWords.changes') }}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          <tr v-for="title in shown" :key="title.publicId" class="is-clickable" :class="{ 'is-active': pickedIds.has(title.publicId) && canPick(title) }" :data-testid="`models-${title.publicId}`" @click="router.push(pathOf(title))">
            <!-- biome-ignore lint/a11y/useKeyWithClickEvents: the box inside is the control; this only keeps the row from opening -->
            <td class="select-none !p-0" @click.stop @click.capture="isRange ||= $event.shiftKey">
              <Tick v-if="canPick(title)" class="h-[74px]" :checked="pickedIds.has(title.publicId)" :label="t('adminWords.pick', { title: title.title })" :test-id="`models-pick-${title.publicId}`" @pick="pick(title, $event)" />
            </td>
            <td class="w-full max-w-0 !ps-0">
              <div class="flex min-w-0 items-center gap-3.5">
                <ModelCover :title="title" class="h-14 w-10" />
                <div class="flex min-w-0 flex-1 flex-col gap-x-6 gap-y-1 sm:flex-row sm:items-center sm:justify-between">
                  <div class="min-w-0">
                    <NuxtLink :to="pathOf(title)" class="block truncate text-sm font-medium text-ink hover:underline" @click.stop>{{ title.title }}</NuxtLink>
                    <div v-if="title.japanese !== title.title" class="truncate text-xs text-ink-muted" lang="ja">{{ title.japanese }}</div>
                  </div>
                  <ModelTitleState :title="title" :can-run="isConnected" class="shrink-0" @run="start([title.publicId])" />
                </div>
              </div>
            </td>
            <td class="!hidden text-right text-sm tabular-nums text-ink-muted sm:!table-cell" data-testid="models-changes">{{ title.state === 'unread' && title.changes === 0 ? '—' : formatNumber(title.changes) }}</td>
            <td class="whitespace-nowrap">
              <span class="models__open sm:ps-6" data-testid="models-open">
                <span class="hidden sm:inline">{{ t('adminWords.open') }}</span>
                <UiBaseIcon :path="mdiChevronRight" :size="18" w="w-[18px]" h="h-[18px]" />
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- In sight however long the list is, so what is picked and how the queue goes are where the button was. -->
    <TransitionGroup name="models-bar" tag="div" class="models__dock">
      <section v-if="tab === 'titles' && picked.length > 0" key="picked" class="models__bar" :aria-label="t('adminWords.selection')" data-testid="models-bar">
        <p class="min-w-0 flex-1 text-sm tabular-nums">
          <span class="font-semibold text-ink">{{ t('adminWords.selected', { count: formatNumber(picked.length) }, picked.length) }}</span>
          <span class="block text-ink-muted sm:ms-2 sm:inline" data-testid="models-bar-about">{{ aboutOf(picked).time }} · {{ aboutOf(picked).cost }}</span>
        </p>
        <button type="button" class="nd-btn-accent" :disabled="!isConnected" data-testid="models-run-picked" @click="runPicked">
          <UiBaseIcon :path="isConnected ? mdiPlay : mdiLockOutline" :size="18" w="w-[18px]" h="h-[18px]" />{{ t('adminWords.run') }}
        </button>
        <button type="button" class="nd-btn-ghost nd-btn-icon" :aria-label="t('adminWords.clear')" :title="t('adminWords.clear')" data-testid="models-clear" @click="pickedIds = new Set()">
          <UiBaseIcon :path="mdiClose" :size="18" w="w-[18px]" h="h-[18px]" />
        </button>
      </section>
      <ModelRun v-if="run" key="run" class="models__bar" :run="run" :reading="reading" :is-stopping="isStopping" @stop="stop" />
    </TransitionGroup>

    <CommonConfirmModal
      :visible="isAsking"
      :title="t(isAgain ? 'adminWords.askAgain' : 'adminWords.ask', { count: formatNumber(all.length) }, all.length)"
      :description="t('adminWords.askAbout', aboutOf(all))"
      :confirm-label="t('adminWords.run')"
      confirm-class="bg-button-accent-main text-on-accent hover:bg-button-accent-hover"
      data-testid="models-ask"
      @confirm="runAll"
      @cancel="isAsking = false"
    />
  </div>
</template>

<style scoped>
.models__open {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 14px;
  color: var(--ink-muted);
}

tr:hover .models__open {
  color: var(--ink);
}

.models__dock {
  position: sticky;
  bottom: 16px;
  z-index: 10;
  display: grid;
  gap: 8px;
  max-width: 560px;
  margin-inline: auto;
}

.models__bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 10px 10px 18px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--surface);
  box-shadow: 0 12px 32px rgb(0 0 0 / 35%);
}

.models-bar-enter-active,
.models-bar-leave-active {
  transition:
    opacity 0.15s ease,
    transform 0.15s ease;
}

.models-bar-enter-from,
.models-bar-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
