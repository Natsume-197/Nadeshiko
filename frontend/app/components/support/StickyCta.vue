<script setup lang="ts">
import { SUPPORT_TIERS } from '~/utils/supportTiers';

/**
 * The price, always one tap away on a phone: a bar along the bottom that jumps to the tier cards. It shows once the
 * hero's own button has scrolled away and leaves when the cards are on screen. Supporters never see it.
 */

const { t } = useI18n();
const { formatUsdWhole } = useFormat();

const lowestPrice = formatUsdWhole(Math.min(...SUPPORT_TIERS.map((tier) => tier.priceUsd)));
const isSupporter = useState<boolean>('supporters-is-supporter', () => false);

const heroCtaVisible = ref(true);
const tiersVisible = ref(false);
const show = computed(() => !isSupporter.value && !heroCtaVisible.value && !tiersVisible.value);

function trackCta() {
  usePostHog()?.capture('supporters_cta_clicked', { source: 'sticky' });
}

let observer: IntersectionObserver | null = null;
onMounted(() => {
  if (typeof IntersectionObserver === 'undefined') return;
  const heroCta = document.querySelector('[data-testid="support-hero-price"]');
  const tiers = document.querySelector('[data-testid="support-tier-cards"]');
  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.target === heroCta) heroCtaVisible.value = entry.isIntersecting;
      if (entry.target === tiers) tiersVisible.value = entry.isIntersecting;
    }
  });
  if (heroCta) observer.observe(heroCta);
  if (tiers) observer.observe(tiers);
});
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <div
    class="sticky-cta fixed inset-x-0 bottom-0 z-40 border-t border-hairline bg-[color-mix(in_srgb,var(--background)_90%,transparent)] px-4 pt-3 backdrop-blur md:hidden"
    :class="show ? 'is-shown' : 'pointer-events-none'"
    :inert="!show"
    data-testid="support-sticky-cta"
  >
    <a
      href="#support"
      class="flex h-12 w-full items-center justify-center rounded-full bg-brand-solid text-[15px] font-semibold text-on-accent transition-colors hover:bg-brand-hover"
      @click="trackCta"
    >
      {{ t('supporters.hero.from', { price: lowestPrice }) }}
    </a>
  </div>
</template>

<style scoped>
.sticky-cta {
  padding-bottom: calc(0.75rem + env(safe-area-inset-bottom));
  translate: 0 100%;
  transition: translate 0.3s cubic-bezier(0.22, 1, 0.36, 1);
}
.sticky-cta.is-shown {
  translate: 0 0;
}
@media (prefers-reduced-motion: reduce) {
  .sticky-cta {
    transition: none;
  }
}
</style>
