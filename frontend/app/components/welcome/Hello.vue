<script setup lang="ts">
import { mdiArrowRight } from '@mdi/js';

/** Before any question: a greeting, with the page's Japanese words behind it, and one button. As the big apps open: nothing to read yet,
 * nothing to choose but to begin. No covers: around a greeting they would be someone else's art as decoration. */
defineProps<{ busy: boolean }>();
const emit = defineEmits<{ start: []; later: [] }>();
const { t } = useI18n();

</script>

<template>
  <section class="hello">
    <div class="greeting">
      <img src="/logo-38d6e06a.webp" width="88" height="88" class="logo" :alt="t('common.logoAlt')" />
      <i18n-t keypath="welcome.helloTitle" tag="h1" scope="global" data-next tabindex="-1"
        ><template #name><span class="text-brand">Nadeshiko</span></template></i18n-t
      >
      <p>{{ t('welcome.helloSubtitle') }}</p>
      <button type="button" class="start" :disabled="busy" @click="emit('start')">
        {{ t('welcome.helloStart') }}<UiBaseIcon :path="mdiArrowRight" size="18" />
      </button>
      <button type="button" class="later" :disabled="busy" @click="emit('later')">{{ t('welcome.helloLater') }}</button>
    </div>
  </section>
</template>

<style scoped>
.hello {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  place-content: center;
  min-height: calc(100dvh - 140px);
}
.greeting {
  position: relative;
  display: grid;
  justify-items: center;
  gap: 10px;
}
/* The words come up as the page opens; the logo is there already and stays still. */
.greeting > :not(.logo) {
  animation: rise 600ms cubic-bezier(0.2, 0.8, 0.2, 1) 120ms both;
}
.logo {
  margin-bottom: 2px;
  border-radius: 24px;
}
.greeting :deep(h1) {
  font-size: clamp(30px, 5vw, 42px);
  line-height: 1.1;
}
.greeting p {
  max-width: 440px;
  color: var(--ink-muted);
  font-size: 18px;
  text-wrap: balance;
}
.start {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: min(100%, 360px);
  min-height: 54px;
  margin-top: 18px;
  border-radius: 14px;
  background: var(--accent);
  color: #fff;
  font-size: 17px;
  font-weight: 700;
  transition: transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
}
.start:hover {
  filter: brightness(1.1);
  transform: translateY(-1px);
}
.later {
  min-height: 44px;
  padding-inline: 12px;
  color: var(--ink-muted);
  font-size: 14px;
  font-weight: 600;
}
.later:hover {
  color: var(--ink);
}
button:disabled {
  opacity: 0.6;
  cursor: wait;
}
@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(14px);
  }
}
</style>

