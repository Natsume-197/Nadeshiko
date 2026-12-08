<script setup lang="ts">
import { mdiBookCheckOutline, mdiClose, mdiCogOutline, mdiLockOutline } from '@mdi/js';
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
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

const seedTier = SUPPORT_TIERS.find((tier) => tier.key === 'seed');
const seedPrice = formatUsdWhole(seedTier?.priceUsd);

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
    usePostHog()?.capture('smart_search_upgrade_clicked', { level: lvl, source: 'search-chip' });
    paywallPrompt.value = { reason: 'upgrade', level: lvl };
    return;
  }
  paywallPrompt.value = null;
  setComprehensionFilter(lvl, 'exact');
  emit('selected');
}

function dismissPaywall() {
  paywallPrompt.value = null;
}

watch(paywallPrompt, (prompt) => {
  if (!prompt || !import.meta.client) return;
  usePostHog()?.capture('smart_search_paywall_shown', {
    source: 'search-chip',
    level: prompt.level ?? null,
  });
});

function trackPaywallCta() {
  usePostHog()?.capture('smart_search_paywall_cta_clicked', { source: 'search-chip' });
}
</script>

<template>
  <!-- `contents` keeps the card the only flex item in the drawer. The paywall
       is a sibling dialog, not a block inside the card. -->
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
        <!-- Same track as the A–Z / most-sentences toggle. The off segment is a
             dash so a long "off" word cannot overflow a fifth of the drawer. -->
        <fieldset
          data-testid="comprehension-levels"
          class="nd-segmented flex min-w-0 gap-0.5 rounded-md border border-hairline p-0.5 text-xs"
        >
          <legend class="sr-only">{{ t('comprehensionFilter.title') }}</legend>
          <button
            type="button"
            data-testid="comprehension-level-off"
            :aria-pressed="level === null"
            :aria-label="t('comprehensionFilter.off')"
            :title="t('comprehensionFilter.off')"
            class="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded px-0.5 py-1 transition-colors motion-reduce:transition-none"
            :class="
              level === null
                ? 'bg-control-hover text-ink font-semibold shadow-sm'
                : 'text-ink-faint hover:text-ink'
            "
            @click="selectLevel(null)"
          >
            <span aria-hidden="true" class="leading-none">–</span>
            <span v-if="showCounts" aria-hidden="true" class="invisible text-[10px] leading-none">0</span>
          </button>
          <button
            v-for="lvl in LEVELS"
            :key="lvl"
            type="button"
            :data-testid="`comprehension-level-${lvl}`"
            :aria-pressed="level === lvl"
            :aria-label="levelAria(lvl)"
            class="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded px-0.5 py-1 transition-colors motion-reduce:transition-none"
            :class="
              level === lvl
                ? 'bg-control-hover text-ink font-semibold shadow-sm'
                : 'text-ink-faint hover:text-ink'
            "
            @click="selectLevel(lvl)"
          >
            <span class="inline-flex items-center gap-0.5 leading-none whitespace-nowrap">
              <span class="tabular-nums">i+{{ lvl }}</span>
              <UiBaseIcon
                v-if="isLocked(lvl)"
                :path="mdiLockOutline"
                size="12"
                w="w-3"
                h="h-3"
                class="shrink-0"
              />
            </span>
            <span
              v-if="showCounts"
              class="text-[10px] font-normal leading-none text-ink-faint tabular-nums"
            >
              {{ formatCount(classCounts?.[lvl]) }}
            </span>
          </button>
        </fieldset>

        <p
          v-if="showFreeRemaining"
          data-testid="smart-search-free-remaining"
          class="truncate px-0.5 text-[11px] leading-4 text-ink-faint"
          :title="t('comprehensionFilter.freeRemaining', { count: freeRemainingCount })"
        >
          {{ t('comprehensionFilter.freeRemaining', { count: freeRemainingCount }) }}
        </p>

        <p v-else-if="!user.isLoggedIn" class="px-0.5 text-[11px] leading-4 text-ink-muted">
          <button
            type="button"
            data-testid="smart-search-sign-in"
            class="font-semibold text-brand hover:underline"
            @click="openLoginModal('smart_search')"
          >
            {{ t('comprehensionFilter.signIn') }}
          </button>
        </p>
      </div>
    </div>

    <!-- Above the filter drawer (z-80). BaseModal traps focus, closes on Escape, and restores focus. -->
    <CommonBaseModal
      data-testid="smart-search-paywall"
      :open="paywallPrompt !== null"
      z-index-class="z-[90]"
      overlay-class="items-center justify-center bg-fixed-scrim/60 px-4"
      panel-class="w-full max-w-[17.5rem] rounded-xl border border-hairline bg-background p-4 shadow-xl"
      labelledby="smart-search-paywall-title"
      @close="dismissPaywall"
    >
      <div class="flex items-start gap-2">
        <h2 id="smart-search-paywall-title" class="min-w-0 flex-1 pt-0.5 text-sm font-semibold leading-5 text-ink">
          {{ t('comprehensionFilter.paywall.title') }}
        </h2>
        <button
          type="button"
          data-testid="smart-search-paywall-dismiss"
          class="-mr-1 -mt-1 inline-flex size-7 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-surface-hover hover:text-ink"
          :aria-label="t('common.close')"
          @click="dismissPaywall"
        >
          <UiBaseIcon :path="mdiClose" size="16" w="w-4" h="h-4" />
        </button>
      </div>
      <p class="mt-1.5 text-xs leading-relaxed text-ink-muted">
        {{ t('comprehensionFilter.paywall.body', { price: seedPrice }) }}
      </p>
      <p v-if="showFreeRemaining" class="mt-2 text-[11px] leading-4 text-ink-faint">
        {{ t('comprehensionFilter.freeRemaining', { count: freeRemainingCount }) }}
      </p>
      <NuxtLink
        :to="localePath('/supporters')"
        data-autofocus
        class="nd-btn-accent mt-3.5 w-full"
        @click="trackPaywallCta"
      >
        {{ t('comprehensionFilter.paywall.unlock') }}
      </NuxtLink>
    </CommonBaseModal>
  </div>
</template>
