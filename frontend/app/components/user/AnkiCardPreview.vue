<script setup lang="ts">
import { mdiFullscreen, mdiFullscreenExit, mdiWeatherNight, mdiWhiteBalanceSunny } from '@mdi/js';
import BaseModal from '~/components/common/BaseModal.vue';
import { ankiStore } from '~/stores/anki';
import { cardDocument, prepareCard, type AnkiTemplate } from '~/utils/ankiCardPreview';

const props = defineProps<{
  card: AnkiTemplate;
  css: string;
  values: Map<string, string>;
  ordinal: number;
  images?: ReadonlyMap<string, string>;
}>();
const back = defineModel<boolean>('back', { required: true });
const anki = ankiStore();
const { t } = useI18n();
const expanded = ref(false);
const theme = document.documentElement.dataset.theme;
const night = ref(theme === 'system' ? window.matchMedia('(prefers-color-scheme: dark)').matches : theme !== 'light');
const prepared = computed(() => prepareCard(props.card, props.css, props.values, back.value));
const media = shallowRef(new Map<string, string>());

// A profile change remounts the viewer. Only fetch flat media filenames actually referenced by this face.
const requested = computed(() => JSON.stringify(prepared.value.files.filter(file => !props.images?.has(file))));
watch(requested, async (_, __, cleanup) => {
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const files = prepared.value.files.filter(file => !props.images?.has(file));
  const loaded = new Map<string, string>();
  let bytes = 0;
  for (const file of files) {
    const cached = media.value.get(file);
    if (cached) {
      loaded.set(file, cached);
      bytes += cached.length;
    }
  }
  const pending = files.filter(file => !loaded.has(file));
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]);
  async function load() {
    while (!signal.aborted && bytes < 32000000) {
      const file = pending.shift();
      if (!file) return;
      const url = await anki.retrieveMediaDataUrl(file, signal).catch(() => null);
      if (!url || signal.aborted || bytes + url.length > 32000000) continue;
      bytes += url.length;
      loaded.set(file, url);
    }
  }
  await Promise.all([load(), load(), load()]);
  if (!controller.signal.aborted) media.value = loaded;
}, { immediate: true });

const srcdoc = computed(() => cardDocument(prepared.value, props.ordinal, night.value,
  new Map([...media.value, ...(props.images ?? [])])));
const themeLabel = computed(() => t(night.value ? 'navbar.buttons.lightMode' : 'navbar.buttons.darkMode'));
const expandLabel = computed(() => t(expanded.value ? 'adminLayout.close' : 'accountSettings.anki.fullscreen'));
const modalProps = computed(() => expanded.value ? {
  open: true,
  label: props.card.name,
  panelClass: 'flex h-full w-full flex-col gap-2 bg-surface p-3',
  overlayClass: 'items-stretch',
  zIndexClass: 'z-[80]',
  onClose: () => { expanded.value = false; },
} : { class: 'flex min-w-0 flex-col gap-2' });
</script>

<template>
  <component :is="expanded ? BaseModal : 'div'" v-bind="modalProps">
    <div class="flex flex-wrap items-center gap-2">
      <div class="nd-settings-segments nd-settings-inset me-auto">
        <button v-for="side in [false, true]" :key="String(side)" type="button" :aria-pressed="back === side"
          @click="back = side">{{ side ? t('accountSettings.anki.cardBack') : t('accountSettings.anki.cardFront') }}</button>
      </div>
      <button type="button" class="nd-btn !size-8 !p-0" :title="themeLabel" :aria-label="themeLabel" @click="night = !night">
        <UiBaseIcon :path="night ? mdiWhiteBalanceSunny : mdiWeatherNight" size="16" />
      </button>
      <button type="button" class="nd-btn !size-8 !p-0" :title="expandLabel" :aria-label="expandLabel" @click="expanded = !expanded">
        <UiBaseIcon :path="expanded ? mdiFullscreenExit : mdiFullscreen" size="18" />
      </button>
    </div>
    <iframe sandbox="" referrerpolicy="no-referrer" :title="card.name" :srcdoc="srcdoc"
      class="block min-h-0 w-full rounded-lg border-0" :class="expanded ? 'flex-1' : 'h-[clamp(18rem,50dvh,34rem)]'" />
  </component>
</template>
