<script setup lang="ts">
import { mdiBookCheckOutline, mdiHeadphones, mdiNumeric1BoxOutline } from '@mdi/js';
import { FREE_DAILY_SMART_SEARCH_LIMIT } from '@brigadasos/nadeshiko-shared/smartSearchAccess';
import { SUPPORT_TIERS, tierCheckoutUrl } from '~/utils/supportTiers';

/**
 * The i+N pitch on /supporters, between the shared perks and the tier cards.
 * The price and the daily sample count come from the same constants the rest of the site uses.
 */
const { t } = useI18n();
const { formatUsdWhole } = useFormat();

const seedTier = SUPPORT_TIERS.find((tier) => tier.key === 'seed');
if (!seedTier) throw new Error('SUPPORT_TIERS is missing the Seed tier');
const seed = seedTier;
const checkoutUrl = tierCheckoutUrl(seed);

onMounted(() => {
  usePostHog()?.capture('smart_search_paywall_shown', { source: 'supporters' });
});

function trackCta() {
  usePostHog()?.capture('smart_search_paywall_cta_clicked', { source: 'supporters' });
}
</script>

<template>
  <section id="smart-search" class="supporters-band scroll-mt-16" data-testid="support-smart-search">
    <!-- biome-ignore lint/a11y/noHeaderScope: vue-i18n scope, not a table header -->
    <i18n-t keypath="support.smartSearch.headline" tag="h2" scope="global" data-reveal class="text-center text-3xl font-bold leading-tight tracking-[-0.03em] text-ink md:text-[2.6rem]">
      <template #accent>
        <span class="text-brand">{{ t('support.smartSearch.headlineAccent') }}</span>
      </template>
    </i18n-t>
    <p data-reveal class="mx-auto mt-5 max-w-2xl text-center text-[17px] leading-relaxed text-ink-muted" style="--reveal-step: 1">
      {{ t('support.smartSearch.body') }}
    </p>

    <ul class="mt-12 grid gap-5 md:grid-cols-3">
      <li class="smart-card" data-reveal style="--reveal-step: 0" data-testid="support-smart-search-included">
        <span class="smart-icon bg-emerald-500/15 text-emerald-500" aria-hidden="true">
          <UiBaseIcon :path="mdiBookCheckOutline" :size="22" />
        </span>
        <p class="mt-4 text-lg font-bold tracking-tight text-ink">{{ t('support.tiers.seed') }}</p>
        <p class="mt-2 text-[15px] leading-relaxed text-ink-muted">
          {{ t('support.smartSearch.included', { price: formatUsdWhole(seed.priceUsd) }) }}
        </p>
      </li>
      <li class="smart-card" data-reveal style="--reveal-step: 1" data-testid="support-smart-search-samples">
        <span class="smart-icon bg-brand/15 text-brand" aria-hidden="true">
          <UiBaseIcon :path="mdiHeadphones" :size="22" />
        </span>
        <p class="mt-4 text-lg font-bold tracking-tight text-ink">i+N</p>
        <p class="mt-2 text-[15px] leading-relaxed text-ink-muted">
          {{ t('support.smartSearch.samples', { count: FREE_DAILY_SMART_SEARCH_LIMIT }) }}
        </p>
      </li>
      <li class="smart-card" data-reveal style="--reveal-step: 2">
        <span class="smart-icon bg-pink-500/15 text-pink-500" aria-hidden="true">
          <UiBaseIcon :path="mdiNumeric1BoxOutline" :size="22" />
        </span>
        <p class="mt-4 text-lg font-bold tracking-tight text-ink">{{ t('support.smartSearch.howTo') }}</p>
        <ol class="mt-2 list-decimal space-y-1.5 ps-5 text-[15px] leading-relaxed text-ink-muted">
          <li>{{ t('support.smartSearch.stepImport') }}</li>
          <li>{{ t('support.smartSearch.stepPick') }}</li>
        </ol>
      </li>
    </ul>

    <div data-reveal class="mt-10 flex justify-center" style="--reveal-step: 1">
      <a
        :href="checkoutUrl"
        target="_blank"
        rel="noopener"
        data-testid="support-smart-search-cta"
        class="inline-flex h-14 items-center justify-center rounded-full bg-brand-solid px-9 text-base font-semibold text-on-accent transition-colors hover:bg-brand-hover"
        @click="trackCta"
      >
        {{ t('support.smartSearch.cta') }}
      </a>
    </div>
  </section>
</template>

<style scoped>
.smart-card {
  min-width: 0;
  border-radius: 1.5rem;
  background: var(--card-background);
  padding: 1.5rem;
}
.smart-icon {
  display: flex;
  height: 2.75rem;
  width: 2.75rem;
  align-items: center;
  justify-content: center;
  border-radius: 1rem;
}
</style>
