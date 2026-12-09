<script setup lang="ts">
import { mdiBookCheckOutline, mdiClose, mdiCogOutline, mdiHeart, mdiLock } from '@mdi/js';
import {
  FREE_DAILY_SMART_SEARCH_LIMIT,
  isSmartSearchFilterAllowed,
} from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { useVocabulary, type ComprehensionLevel } from '~/composables/useVocabulary';
import { SUPPORT_TIERS } from '~/utils/supportTiers';

const { t } = useI18n();
const { formatNumber, formatUsdWhole } = useFormat();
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

/** The cheapest tier that lifts the daily limit. Readers see a price, never the tier's name. */
const lowestTier = SUPPORT_TIERS.find((tier) => tier.key === 'seed');
const lowestPrice = formatUsdWhole(lowestTier?.priceUsd);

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
const showCounts = computed(() => Boolean(overview.value && classCounts.value));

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

const freeRemainingCount = computed(() => overview.value?.quota?.remaining ?? 0);

/** What a non-patron has left, in the card's top corner. Patrons and admins see no badge. */
const freeBadge = computed(() => {
  if (showFreeRemaining.value) return t('comprehensionFilter.freeRemaining', { count: freeRemainingCount.value });
  if (!user.isLoggedIn) return t('comprehensionFilter.freePerDay', { count: FREE_DAILY_SMART_SEARCH_LIMIT });
  return '';
});

/** The locked level whose upsell shows under the levels, in this card only. */
const upsellLevel = ref<ComprehensionLevel | null>(null);

function levelAria(lvl: ComprehensionLevel): string {
  const count = classCounts.value?.[lvl];
  const countText = count === undefined ? '' : `, ${formatCount(count)}`;
  const locked = isLocked(lvl) ? `, ${t('comprehensionFilter.locked')}` : '';
  return `i+${lvl}${countText}${locked}`;
}

function selectLevel(lvl: ComprehensionLevel | null) {
  if (lvl !== null && !user.isLoggedIn) {
    openLoginModal('smart_search');
    return;
  }
  if (lvl !== null && isLocked(lvl)) {
    if (upsellLevel.value === lvl) {
      upsellLevel.value = null;
      return;
    }
    upsellLevel.value = lvl;
    const posthog = usePostHog();
    posthog?.capture('smart_search_upgrade_clicked', { level: lvl, source: 'search-chip' });
    posthog?.capture('smart_search_paywall_shown', { source: 'search-chip', level: lvl });
    return;
  }
  upsellLevel.value = null;
  paywallPrompt.value = null;
  setComprehensionFilter(lvl, 'exact');
  emit('selected');
}

function dismissPaywall() {
  paywallPrompt.value = null;
}

/** Set from outside the card (a title page, a 429 fallback): the card may be in a closed drawer, so it is a dialog. */
watch(paywallPrompt, (prompt) => {
  if (!prompt || !import.meta.client) return;
  usePostHog()?.capture('smart_search_paywall_shown', {
    source: 'search-dialog',
    level: prompt.level ?? null,
  });
});

function trackPaywallCta(source: 'search-chip' | 'search-dialog') {
  usePostHog()?.capture('smart_search_paywall_cta_clicked', { source });
}
</script>

<template>
  <!-- `contents` keeps the card the only flex item in the drawer. The dialog
       is a sibling, not a block inside the card. -->
  <div class="contents">
    <div
      v-if="showMenu"
      data-testid="comprehension-filter"
      class="w-full rounded-lg border border-hairline bg-button-primary-main text-sm"
    >
      <div class="flex items-stretch">
        <div class="flex min-w-0 flex-1 items-center gap-2.5 py-2.5 pl-4 pr-2 font-semibold text-ink">
          <UiBaseIcon :path="mdiBookCheckOutline" size="18" class="shrink-0" />
          <span class="min-w-0 flex-1 truncate">{{ t('comprehensionFilter.title') }}</span>
          <span
            v-if="freeBadge"
            :data-testid="showFreeRemaining ? 'smart-search-free-remaining' : 'smart-search-free-badge'"
            class="shrink-0 rounded border border-hairline bg-lift-strong px-1.5 py-0.5 text-[10px] font-semibold leading-none text-ink-muted tabular-nums"
          >
            {{ freeBadge }}
          </span>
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

      <div class="flex flex-col gap-1.5 px-3 pb-2.5">
        <!-- Same track as the A–Z / most-sentences toggle. "All" turns the filter off, and so does
             pressing the active level again. -->
        <fieldset
          data-testid="comprehension-levels"
          class="nd-segmented flex min-w-0 gap-0.5 rounded-md border border-hairline p-0.5 text-xs"
        >
          <legend class="sr-only">{{ t('comprehensionFilter.title') }}</legend>
          <button
            type="button"
            data-testid="comprehension-level-all"
            :aria-pressed="level === null"
            class="flex min-w-0 flex-1 items-center justify-center rounded px-0.5 py-1 transition-colors motion-reduce:transition-none"
            :class="level === null ? 'bg-control-hover text-ink font-semibold shadow-sm' : 'text-ink-faint hover:text-ink'"
            @click="selectLevel(null)"
          >
            <span class="truncate leading-none">{{ t('comprehensionFilter.all') }}</span>
          </button>
          <button
            v-for="lvl in LEVELS"
            :key="lvl"
            type="button"
            :data-testid="`comprehension-level-${lvl}`"
            :aria-pressed="level === lvl"
            :aria-label="levelAria(lvl)"
            :title="level === lvl ? t('comprehensionFilter.off') : undefined"
            class="relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded px-0.5 py-1 transition-colors motion-reduce:transition-none"
            :class="[
              level === lvl
                ? 'bg-control-hover text-ink font-semibold shadow-sm'
                : 'text-ink-faint hover:text-ink',
              upsellLevel === lvl && 'bg-surface-hover',
            ]"
            @click="selectLevel(level === lvl ? null : lvl)"
          >
            <span
              class="leading-none whitespace-nowrap tabular-nums"
              :class="isLocked(lvl) && 'opacity-50'"
            >i+{{ lvl }}</span>
            <span
              v-if="showCounts"
              class="text-[10px] font-normal leading-none text-ink-faint tabular-nums"
              :class="isLocked(lvl) && 'opacity-50'"
            >
              {{ formatCount(classCounts?.[lvl]) }}
            </span>
            <span
              v-if="isLocked(lvl)"
              aria-hidden="true"
              data-testid="comprehension-level-lock"
              class="absolute right-1 top-0.5 inline-flex size-3 items-center justify-center rounded-full bg-brand text-fixed-white"
            >
              <UiBaseIcon :path="mdiLock" size="8" w="w-2" h="h-2" />
            </span>
          </button>
        </fieldset>

        <div
          v-if="upsellLevel !== null"
          data-testid="smart-search-upsell"
          class="flex items-center gap-2.5 rounded-md border border-hairline bg-background py-1.5 pl-3 pr-1.5 text-xs"
        >
          <span class="min-w-0 flex-1 truncate text-ink-muted">
            <span class="font-semibold text-ink">{{ t('comprehensionFilter.paywall.title') }}</span>
            · {{ t('comprehensionFilter.paywall.price', { price: lowestPrice }) }}
          </span>
          <NuxtLink
            :to="localePath('/supporters')"
            data-testid="smart-search-upsell-cta"
            class="inline-flex shrink-0 items-center gap-1 rounded-md border border-hairline bg-surface-hover px-2.5 py-1 font-semibold text-ink hover:bg-control-hover"
            @click="trackPaywallCta('search-chip')"
          >
            <UiBaseIcon :path="mdiHeart" size="12" w="w-3" h="h-3" class="text-brand" />
            {{ t('comprehensionFilter.paywall.support') }}
          </NuxtLink>
        </div>
      </div>
    </div>

    <!-- Above the filter drawer (z-80). BaseModal traps focus, closes on Escape, and restores focus. -->
    <CommonBaseModal
      data-testid="smart-search-paywall"
      :open="paywallPrompt !== null"
      z-index-class="z-[90]"
      overlay-class="items-center justify-center bg-fixed-scrim/60 px-4"
      panel-class="relative w-full max-w-[15rem] rounded-xl border border-hairline bg-background px-4 pb-4 pt-5 text-center shadow-xl"
      labelledby="smart-search-paywall-title"
      @close="dismissPaywall"
    >
      <button
        type="button"
        data-testid="smart-search-paywall-dismiss"
        class="absolute right-2 top-2 inline-flex size-7 items-center justify-center rounded-full text-ink-muted hover:bg-surface-hover hover:text-ink"
        :aria-label="t('common.close')"
        @click="dismissPaywall"
      >
        <UiBaseIcon :path="mdiClose" size="16" w="w-4" h="h-4" />
      </button>
      <UiBaseIcon :path="mdiHeart" size="20" w="w-5" h="h-5" class="mx-auto text-brand" />
      <h2 id="smart-search-paywall-title" class="mt-1.5 text-sm font-semibold text-ink">
        {{ t('comprehensionFilter.paywall.title') }}
      </h2>
      <p class="mt-0.5 text-xs text-ink-muted">
        {{ t('comprehensionFilter.paywall.price', { price: lowestPrice }) }}
      </p>
      <NuxtLink
        :to="localePath('/supporters')"
        data-autofocus
        class="mt-3.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-hairline bg-surface-hover px-3 py-2 text-xs font-semibold text-ink hover:bg-control-hover"
        @click="trackPaywallCta('search-dialog')"
      >
        <UiBaseIcon :path="mdiHeart" size="14" w="w-3.5" h="h-3.5" class="text-brand" />
        {{ t('comprehensionFilter.paywall.supportOnPatreon') }}
      </NuxtLink>
    </CommonBaseModal>
  </div>
</template>
