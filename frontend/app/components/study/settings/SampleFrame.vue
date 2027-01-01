<script setup lang="ts">
import type { CardTemplateId } from '#shared/utils/cardTemplates';
import { useElementSize } from '@vueuse/core';
import type { StudyCard, StudyOptions } from '~/utils/study';
import { TEXT_SCALE } from '~/utils/studyCardFace';

/** One side of a card in a design of the community: as it will be on this device, and then made smaller to fit
 * where it goes. */
const props = defineProps<{
  template: CardTemplateId;
  card: StudyCard;
  look: StudyOptions;
  back: boolean;
  label: string;
  /** To be used, and not only seen: as big as it can be read, and what does not fit is reached as in a review. */
  live?: boolean;
}>();
const emit = defineEmits<{ shown: []; failed: []; play: [url: string] }>();

/** What an answer takes: where there is less room, it is made smaller and not cut. */
const PHONE = { width: 390, height: 560 };
const COMPUTER = { width: 1_000, height: 720 };
/** Smaller than this, a live one is hard to read. */
const READABLE = { phone: 0.8, computer: 0.85 };
const isPhone = usePhone();

const isDark = useIsDark();
const place = useTemplateRef<HTMLElement>('place');
const { width, height } = useElementSize(place);
const small = computed(() => {
  const own = isPhone.value ? PHONE : COMPUTER;
  const whole = Math.min(width.value / own.width, height.value / own.height);
  const scale = props.live && whole > 0 ? Math.min(1, Math.max(whole, READABLE[isPhone.value ? 'phone' : 'computer'])) : whole;
  if (scale === 0) return undefined;
  return { width: `${width.value / scale}px`, height: `${height.value / scale}px`, transform: `scale(${scale})` };
});
const frame = useTemplateRef<{ press: (pressed: KeyboardEventInit) => void }>('frame');
const isDrawn = ref(false);
function show() {
  isDrawn.value = true;
  emit('shown');
}
</script>

<template>
  <div ref="place" class="sample-frame" :inert="!live || undefined">
    <div v-if="small" class="sample-frame__card" :class="{ 'is-drawn': isDrawn }" :style="small">
      <StudyTemplateFrame
        ref="frame"
        :key="template"
        :template="template"
        :card="card"
        :revealed="back"
        :front="look.front"
        :hide-translation="look.hideTranslation"
        :dictionaries="look.dictionaries"
        :dark="isDark"
        :zoom="TEXT_SCALE[look.textSize]"
        :label="label"
        :phone="isPhone"
        still
        @shown="show"
        @failed="emit('failed')"
        @play="(url) => emit('play', url)"
        @key="(pressed) => frame?.press(pressed)"
      />
    </div>
    <span v-if="!isDrawn" class="nd-spinner sample-frame__wait" aria-hidden="true" />
  </div>
</template>

<style scoped>
.sample-frame {
  position: absolute;
  inset: 0;
}

.sample-frame__card {
  transform-origin: 0 0;
  opacity: 0;
}

.sample-frame__card.is-drawn {
  opacity: 1;
}

.sample-frame__wait {
  position: absolute;
  inset: 0;
  margin: auto;
}
</style>
