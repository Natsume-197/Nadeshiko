<script setup lang="ts">
import { mdiArrowDown } from '@mdi/js';
import { SUPPORT_TIERS } from '~/utils/supportTiers';

/**
 * The Supporters hook: headline on the left, a real i+1 search on a phone on the right.
 * The main button names the lowest price and jumps to the tier cards; the link under it leads to what is included.
 */

const { t } = useI18n();
const { formatUsdWhole } = useFormat();

function trackCta() {
  usePostHog()?.capture('supporters_cta_clicked', { source: 'hero' });
}

const lowestPrice = formatUsdWhole(Math.min(...SUPPORT_TIERS.map((tier) => tier.priceUsd)));
</script>

<template>
  <section
    class="mx-auto grid max-w-5xl items-center gap-14 px-4 pb-24 pt-12 md:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] md:pt-20"
    data-testid="support-hero"
  >
    <div class="text-center md:text-start">
      <!-- biome-ignore lint/a11y/noHeaderScope: vue-i18n scope, not a table header -->
      <i18n-t keypath="supporters.headline" tag="h1" scope="global" class="hero-in text-[2.5rem] font-bold leading-[1.08] tracking-[-0.035em] text-ink md:text-5xl lg:text-[3.5rem]">
        <template #accent>
          <span class="text-brand">{{ t('supporters.headlineAccent') }}</span>
        </template>
      </i18n-t>
      <p class="hero-in mx-auto mt-6 max-w-lg text-lg leading-relaxed text-ink-muted md:mx-0 md:text-xl" style="--hero-step: 1">
        {{ t('supporters.intro') }}
      </p>
      <div class="hero-in mt-9 flex flex-col items-center gap-3 md:items-start" style="--hero-step: 2">
        <a
          href="#support"
          data-testid="support-hero-price"
          class="inline-flex h-14 items-center rounded-full bg-brand-solid px-9 text-base font-semibold text-on-accent transition-colors hover:bg-brand-hover"
          @click="trackCta"
        >
          {{ t('supporters.hero.from', { price: lowestPrice }) }}
        </a>
        <a
          href="#smart-search"
          data-testid="support-hero-more"
          class="inline-flex items-center gap-1.5 px-2 text-sm font-semibold text-ink-muted transition-colors hover:text-ink"
        >
          {{ t('supporters.hero.more') }} <UiBaseIcon :path="mdiArrowDown" size="16" />
        </a>
      </div>
    </div>

    <div class="hero-in flex flex-col items-center" style="--hero-step: 3">
      <!-- Phone with the real search: bezel, side buttons and island drawn in CSS. -->
      <div class="phone relative w-[16.5rem] md:w-[18rem] lg:w-[19.5rem]">
        <span class="phone-button left-[-3px] top-[22%] h-10" aria-hidden="true" />
        <span class="phone-button left-[-3px] top-[32%] h-14" aria-hidden="true" />
        <span class="phone-button right-[-3px] top-[28%] h-20" aria-hidden="true" />
        <div class="phone-body rounded-[3rem] p-[0.6rem]">
          <div class="relative flex aspect-[1/2] flex-col overflow-hidden rounded-[2.45rem] bg-[#000]">
            <!-- Status bar: time, island, signal and battery -->
            <div
              class="relative flex h-9 shrink-0 items-center justify-between bg-[#ef5552] px-6 text-[11px] font-semibold text-[#fff]"
              aria-hidden="true"
            >
              <span>9:41</span>
              <span class="absolute left-1/2 top-[0.45rem] h-[1.35rem] w-[5.2rem] -translate-x-1/2 rounded-full bg-[#000]" />
              <span class="flex items-center gap-1.5">
                <span class="flex items-end gap-[2px]">
                  <span class="h-[4px] w-[3px] rounded-[1px] bg-[#fff]" />
                  <span class="h-[6px] w-[3px] rounded-[1px] bg-[#fff]" />
                  <span class="h-[8px] w-[3px] rounded-[1px] bg-[#fff]" />
                  <span class="h-[10px] w-[3px] rounded-[1px] bg-[#fff]" />
                </span>
                <span class="relative h-[10px] w-[20px] rounded-[3px] border border-[#fff]/70 p-[1px]">
                  <span class="block h-full w-3/4 rounded-[1px] bg-[#fff]" />
                </span>
              </span>
            </div>
            <img
              src="/assets/supporters/hero-smart.webp"
              :alt="t('support.smartSearch.heroAlt')"
              width="780"
              height="1560"
              class="min-h-0 w-full flex-1 object-cover object-top"
              data-testid="support-hero-shot"
            />
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.hero-in {
  animation: hero-in 0.8s cubic-bezier(0.22, 1, 0.36, 1) both;
  animation-delay: calc(var(--hero-step, 0) * 120ms);
}
@keyframes hero-in {
  from {
    opacity: 0;
    transform: translateY(1.25rem);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
.phone-body {
  background: linear-gradient(145deg, #3a3a3f, #111114 45%, #26262b);
  box-shadow:
    0 0 0 1px rgb(255 255 255 / 0.08) inset,
    0 30px 60px -20px rgb(0 0 0 / 0.45);
}
.phone-button {
  position: absolute;
  width: 3px;
  border-radius: 2px;
  background: #2a2a2e;
}
</style>
