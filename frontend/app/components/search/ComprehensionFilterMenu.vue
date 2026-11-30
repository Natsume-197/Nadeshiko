<script setup lang="ts">
import { mdiBookCheckOutline, mdiCogOutline, mdiLockOutline } from '@mdi/js';
import { useVocabulary, type ComprehensionLevel } from '~/composables/useVocabulary';

const { t } = useI18n();
const localePath = useLocalePath();
const {
  overview,
  isEnabled,
  level,
  mode,
  classCounts,
  paywallPrompt,
  setComprehensionFilter,
  activateTrial,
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

function isLocked(lvl: ComprehensionLevel): boolean {
  if (overview.value?.access.unlimited) return false;
  return lvl >= 2;
}

function selectLevel(lvl: ComprehensionLevel | null) {
  if (lvl !== null && isLocked(lvl)) {
    usePostHog()?.capture('smart_search_upgrade_clicked', { level: lvl, source: 'search-chip' });
    paywallPrompt.value = { reason: 'upgrade', level: lvl };
    return;
  }
  paywallPrompt.value = null;
  setComprehensionFilter(lvl, mode.value);
  emit('selected');
}

async function onStartTrialFromPaywall() {
  const ok = await activateTrial();
  if (ok && paywallPrompt.value?.level !== undefined) {
    const target = paywallPrompt.value.level as ComprehensionLevel;
    paywallPrompt.value = null;
    setComprehensionFilter(target, mode.value);
    emit('selected');
  } else {
    paywallPrompt.value = null;
  }
}

function continueRegularSearch() {
  paywallPrompt.value = null;
  setComprehensionFilter(null);
  emit('selected');
}

function toggleMode() {
  setComprehensionFilter(level.value, mode.value === 'exact' ? 'at_most' : 'exact');
  emit('selected');
}
</script>

<template>
  <div
    v-if="isEnabled && overview"
    data-testid="comprehension-filter"
    class="w-full rounded-lg border bg-button-primary-main text-sm"
    :class="level !== null ? 'border-brand/60' : 'border-hairline'"
  >
    <div class="flex items-stretch">
      <div class="flex min-w-0 flex-1 items-center gap-2.5 py-2.5 pl-4 pr-2 font-semibold text-ink">
        <UiBaseIcon :path="mdiBookCheckOutline" size="18" class="shrink-0" :class="level !== null ? 'text-brand' : ''" />
        <span class="min-w-0 flex-1 truncate">{{ t('comprehensionFilter.title') }}</span>
      </div>
      <NuxtLink
        :to="localePath('/user/vocabulary')"
        :title="`${t('comprehensionFilter.manage')} · ${t('comprehensionFilter.knownSummary', { count: overview.counts.known.toLocaleString() })}`"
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
          <span v-if="classCounts" class="text-[10px] font-normal text-ink-faint tabular-nums leading-tight">
            {{ formatCount(classCounts[lvl]) }}
          </span>
        </button>
      </div>

      <div v-if="level !== null" class="flex items-center justify-between px-0.5 text-xs text-ink-muted">
        <button type="button" class="hover:text-ink underline" @click="toggleMode()">
          {{ mode === 'exact' ? t('comprehensionFilter.modeExact', { n: level }) : t('comprehensionFilter.modeAtMost', { n: level }) }}
        </button>
        <span v-if="!overview.access.unlimited" class="tabular-nums">
          {{ t('comprehensionFilter.quotaLeft', { remaining: overview.quota.remaining, limit: overview.quota.limit }) }}
        </span>
      </div>

      <!-- Inline Paywall & 7-day Trial Prompt -->
      <div
        v-if="paywallPrompt"
        data-testid="smart-search-paywall"
        class="mt-1 rounded-lg border border-brand/40 bg-brand/10 p-3 text-xs flex flex-col gap-2"
      >
        <p class="font-semibold text-ink">
          {{
            paywallPrompt.reason === 'quota'
              ? t('comprehensionFilter.paywall.quotaTitle')
              : t('comprehensionFilter.paywall.upgradeTitle')
          }}
        </p>
        <p class="text-ink-muted leading-relaxed">
          {{ t('comprehensionFilter.paywall.body') }}
        </p>
        <div class="flex flex-col gap-1.5 pt-1">
          <button
            v-if="overview.access.trialAvailable"
            type="button"
            class="nd-btn-accent w-full"
            @click="onStartTrialFromPaywall()"
          >
            {{ t('vocabulary.startTrial') }}
          </button>
          <NuxtLink :to="localePath('/support')" class="nd-btn w-full justify-center">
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
