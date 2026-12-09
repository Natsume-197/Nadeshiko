<script setup lang="ts">
import { isSmartSearchFilterAllowed } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { useVocabulary } from '~/composables/useVocabulary';
import { LOW_FREE_SMART_SEARCHES } from '~/utils/smartSearchQuota';
import { SUPPORT_TIERS } from '~/utils/supportTiers';

/**
 * Above the results of an i+N search, for a reader on the free daily samples: how many are left today, and the
 * price that lifts the limit. The filter card shows the same count, but on a phone it sits in a closed drawer.
 */

const { t } = useI18n();
const { formatUsdWhole } = useFormat();
const localePath = useLocalePath();
const { overview } = useVocabulary();

const remaining = computed(() => {
  if (!overview.value || isSmartSearchFilterAllowed(overview.value.access)) return null;
  const left = overview.value.quota?.remaining;
  return typeof left === 'number' ? left : null;
});
function trackCta() {
  usePostHog()?.capture('smart_search_paywall_cta_clicked', { source: 'results', remaining: remaining.value });
}

const lowestPrice = formatUsdWhole(Math.min(...SUPPORT_TIERS.map((tier) => tier.priceUsd)));
</script>

<template>
  <NuxtLink
    v-if="remaining !== null"
    :to="`${localePath('/supporters')}#support`"
    data-testid="smart-search-quota"
    class="mb-3 flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2 text-xs transition-colors"
    :class="
      remaining <= LOW_FREE_SMART_SEARCHES
        ? 'border-brand/40 bg-brand/10 hover:bg-brand/15'
        : 'border-hairline bg-button-primary-main hover:bg-surface-hover'
    "
    @click="trackCta"
  >
    <span
      class="font-semibold tabular-nums"
      :class="remaining <= LOW_FREE_SMART_SEARCHES ? 'text-brand' : 'text-ink'"
    >
      {{ t('comprehensionFilter.freeRemaining', { count: remaining }) }}
    </span>
    <span class="text-ink-muted">
      <span class="font-semibold text-ink">{{ t('comprehensionFilter.paywall.title') }}</span>
      · {{ t('comprehensionFilter.paywall.price', { price: lowestPrice }) }}
    </span>
  </NuxtLink>
</template>
