<script setup lang="ts">
import { mdiBookCheckOutline, mdiCogOutline, mdiLockOutline } from '@mdi/js';
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { useVocabulary, type ComprehensionLevel } from '~/composables/useVocabulary';

const { t } = useI18n();
const { formatNumber } = useFormat();
const localePath = useLocalePath();
const user = userStore();
const { openLoginModal } = useLoginModal();
const {
  overview,
  isEnabled,
  level,
  classCounts,
  paywallPrompt,
  setComprehensionFilter,
  loadOverview,
} = useVocabulary();

function formatCount(n: number | undefined): string {
  if (n === undefined) return '';
  return n >= 1000 ? '1k+' : String(n);
}

const emit = defineEmits<{
  selected: [];
}>();

onMounted(() => {
  loadOverview();
});

const LEVELS: readonly ComprehensionLevel[] = [0, 1, 2, 3];

const showMenu = computed(() => (isEnabled.value && overview.value) || !user.isLoggedIn);

/** Patrons and admins are unlimited. A signed-in reader is locked only after today's samples are gone. */
function isLocked(lvl: ComprehensionLevel): boolean {
  if (!overview.value) return false;
  if (isSmartSearchFilterAllowed(overview.value.access, lvl)) return false;
  return overview.value.quota?.remaining === 0;
}

const showFreeRemaining = computed(
  () =>
    Boolean(overview.value) &&
    !isSmartSearchFilterAllowed(overview.value?.access) &&
    typeof overview.value?.quota?.remaining === 'number',
);

function selectLevel(lvl: ComprehensionLevel | null) {
  if (lvl !== null && !user.isLoggedIn) {
    openLoginModal('smart_search');
    return;
  }
  if (lvl !== null && isLocked(lvl)) {
    usePostHog()?.capture('smart_search_upgrade_clicked', { level: lvl, source: 'search-chip' });
    paywallPrompt.value = { reason: 'upgrade', level: lvl };
    return;
  }
  paywallPrompt.value = null;
  setComprehensionFilter(lvl, 'exact');
  emit('selected');
}

function continueRegularSearch() {
  paywallPrompt.value = null;
  setComprehensionFilter(null);
  emit('selected');
}
</script>

<template>
  <div
    v-if="showMenu"
    data-testid="comprehension-filter"
    class="w-full rounded-lg border border-hairline bg-button-primary-main text-sm"
  >
    <div class="flex items-stretch">
      <div class="flex min-w-0 flex-1 items-center gap-2.5 py-2.5 pl-4 pr-2 font-semibold text-ink">
        <UiBaseIcon :path="mdiBookCheckOutline" size="18" class="shrink-0" />
        <span class="min-w-0 flex-1 truncate">{{ t('comprehensionFilter.title') }}</span>
      </div>
      <NuxtLink
        v-if="overview"
        :to="localePath('/user/vocabulary')"
        :title="`${t('comprehensionFilter.manage')} · ${t('comprehensionFilter.knownSummary', { count: formatNumber(overview.counts.known) })}`"
        :aria-label="t('comprehensionFilter.manage')"
        class="flex shrink-0 items-center border-l border-hairline px-3 text-ink-muted hover:text-ink hover:bg-surface-hover rounded-tr-lg"
      >
        <UiBaseIcon :path="mdiCogOutline" size="18" />
      </NuxtLink>
    </div>

    <div class="px-3 pb-3 pt-0.5 flex flex-col gap-2">
      <div class="grid grid-cols-5 gap-1 rounded-lg border border-hairline bg-background p-0.5">
        <button
          type="button"
          class="rounded-md py-1 text-xs transition-colors"
          :class="
            level === null
              ? 'bg-lift-strong text-ink font-medium shadow-sm'
              : 'text-ink-muted hover:text-ink'
          "
          @click="selectLevel(null)"
        >
          {{ t('comprehensionFilter.off') }}
        </button>
        <button
          v-for="lvl in LEVELS"
          :key="lvl"
          type="button"
          class="flex flex-col items-center justify-center rounded-md py-1 text-xs transition-colors"
          :class="
            level === lvl
              ? 'bg-lift-strong text-ink font-medium shadow-sm'
              : isLocked(lvl)
                ? 'text-ink-muted/50'
                : 'text-ink-muted hover:text-ink'
          "
          @click="selectLevel(lvl)"
        >
          <span class="inline-flex items-center gap-0.5 leading-tight">
            <span>i+{{ lvl }}</span>
            <UiBaseIcon v-if="isLocked(lvl)" :path="mdiLockOutline" size="10" />
          </span>
          <span v-if="overview && classCounts" class="text-[10px] font-normal text-ink-faint tabular-nums leading-tight">
            {{ formatCount(classCounts[lvl]) }}
          </span>
        </button>
      </div>

      <p
        v-if="showFreeRemaining"
        data-testid="smart-search-free-remaining"
        class="px-1 text-[11px] leading-relaxed text-ink-muted"
      >
        {{ t('comprehensionFilter.freeRemaining', { count: overview?.quota?.remaining ?? 0 }) }}
      </p>

      <p v-else-if="!user.isLoggedIn" class="px-1 text-[11px] text-ink-muted">
        <button
          type="button"
          data-testid="smart-search-sign-in"
          class="font-semibold text-brand hover:underline"
          @click="openLoginModal('smart_search')"
        >
          {{ t('comprehensionFilter.signIn') }}
        </button>
      </p>

      <!-- Paywall: Seed on Patreon, after the day's free samples are gone -->
      <div
        v-if="paywallPrompt"
        data-testid="smart-search-paywall"
        class="mt-1 rounded-lg border border-hairline bg-background p-3 text-xs flex flex-col gap-2"
      >
        <p class="font-semibold text-ink">
          {{ t('comprehensionFilter.paywall.upgradeTitle') }}
        </p>
        <p class="text-ink-muted leading-relaxed">
          {{ t('comprehensionFilter.paywall.body') }}
        </p>
        <div class="flex flex-col gap-1.5 pt-1">
          <NuxtLink :to="localePath('/supporters')" class="nd-btn-accent w-full justify-center">
            {{ t('comprehensionFilter.paywall.unlockSeed') }}
          </NuxtLink>
          <button
            type="button"
            class="text-center text-[11px] text-ink-muted hover:text-ink underline pt-0.5"
            @click="continueRegularSearch()"
          >
            {{ t('comprehensionFilter.paywall.continueRegular') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
