<script setup lang="ts">
import type { Media, Segment } from '@brigadasos/nadeshiko-sdk';
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import SentencesYouCanRead from './SentencesYouCanRead.vue';
import { useVocabulary } from '~/composables/useVocabulary';
import { type EpisodeImpact, episodePlan } from '~/utils/episodePlan';
import type { EpisodeWordList, WordStatus } from '~/utils/episodePrep';

export interface EpisodePlanSelection {
  ids: number[];
  unlockedById: Record<number, number>;
  hasImpact: boolean;
}

const props = defineProps<{
  list: EpisodeWordList;
  media: Media;
  title?: string;
  states: Map<number, WordStatus>;
  base: number;
  ready: boolean;
  loading?: boolean;
  initialImpact?: EpisodeImpact | null;
  loadClip?: (id: string) => Promise<Segment | null>;
}>();
const emit = defineEmits<{
  login: [];
  reload: [];
  added: [id: number];
  plan: [selection: EpisodePlanSelection];
  openLevel: [level: 0 | 1 | 2 | 3];
}>();
const user = userStore();
const { isEnabled, hasProfile, overview } = useVocabulary();
const impact = shallowRef<EpisodeImpact | null>(props.initialImpact ?? null);
let usedInitialImpact = Boolean(props.initialImpact);
const pending = ref(false);
const failed = ref(false);
const retry = ref(0);
const profile = computed(() => user.isLoggedIn && isEnabled.value && hasProfile.value);
const report = computed(() => (impact.value && !impact.value.locked ? impact.value : null));
const plan = computed(() => (report.value ? episodePlan(props.list, props.states, impact.value) : []));

/** Count of known words in `props.states`, used to silently refresh impact after "I know it" clicks. */
const knownSignature = computed(() => {
  let count = 0;
  for (const status of props.states.values()) {
    if (status === 'known') count += 1;
  }
  return count;
});

/** Optimistic sentence unlocks from words just marked known in this session before the background refresh returns. */
const optimisticUnlocked = computed(() => {
  if (!report.value) return 0;
  let gain = 0;
  for (const step of report.value.learnNext) {
    if (props.states.get(step.wordId) === 'known' && step.unlocked && step.unlocked > 0) {
      gain += step.unlocked;
    }
  }
  return gain;
});

function emitPlan() {
  if (!report.value || report.value.isSample) {
    emit('plan', { ids: [], unlockedById: {}, hasImpact: false });
    return;
  }
  const unlockedById: Record<number, number> = {};
  for (const row of plan.value) {
    if (row.unlocked && row.unlocked > 0) unlockedById[row.word.id] = row.unlocked;
  }
  emit('plan', {
    ids: plan.value.map((row) => row.word.id),
    unlockedById,
    hasImpact: plan.value.length > 0,
  });
}
onMounted(emitPlan);
watch([report, plan], emitPlan);

let activeController: AbortController | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

async function fetchEpisodeImpact(silent: boolean) {
  if (!profile.value) {
    impact.value = null;
    failed.value = false;
    pending.value = false;
    return;
  }
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  if (!silent) {
    impact.value = null;
    failed.value = false;
    pending.value = true;
  }
  try {
    const result = await $fetch<EpisodeImpact>('/v1/search/comprehension/media/episode-impact', {
      method: 'POST',
      body: { mediaPublicId: props.media.publicId, episode: props.list.episode },
      signal: controller.signal,
      timeout: 15000,
      retry: 0,
    });
    if (!controller.signal.aborted) {
      impact.value = result;
      failed.value = false;
    }
  } catch {
    if (!controller.signal.aborted && !silent) failed.value = true;
  } finally {
    if (!controller.signal.aborted && !silent) pending.value = false;
  }
}

if (import.meta.client) {
  watch(
    () => [user.userId, profile.value, props.media.publicId, props.list.episode, overview.value?.revision, retry.value] as const,
    () => {
      if (usedInitialImpact) {
        usedInitialImpact = false;
        return;
      }
      if (refreshTimer) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
      }
      void fetchEpisodeImpact(false);
    },
    { immediate: true },
  );

  // Silently reconcile exact i+0/i+1/i+2/i+3+ counts after marking words known/unknown.
  watch(knownSignature, () => {
    if (!report.value) return;
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      void fetchEpisodeImpact(true);
    }, 350);
  });
}

onBeforeUnmount(() => {
  activeController?.abort();
  if (refreshTimer) clearTimeout(refreshTimer);
});
</script>

<template>
  <SentencesYouCanRead
    :media-title="title"
    :report="report"
    :can-practice="isSmartSearchFilterAllowed(overview?.access, 1) || (overview?.quota?.remaining ?? 0) > 0"
    :signed-in="user.isLoggedIn"
    :profile="profile"
    :base="base"
    :unlocked="optimisticUnlocked"
    :pending="pending || (profile && loading)"
    :failed="failed || (profile && !ready)"
    @login="emit('login')"
    @reload="retry++; emit('reload')"
    @open-level="emit('openLevel', $event)"
  />
</template>
