<script setup lang="ts">
import type { CardTemplateId } from '#shared/utils/cardTemplates';
import { useElementSize } from '@vueuse/core';
import type { StudyCard, StudyOptions } from '~/utils/study';
import { TEXT_SCALE } from '~/utils/studyCardFace';

/** One side of a card in a design of the community: as on a phone, and then made smaller to fit where it goes. */
defineProps<{ template: CardTemplateId; card: StudyCard; look: StudyOptions; back: boolean; label: string }>();
const emit = defineEmits<{ failed: [] }>();

const PHONE = 390;

const isDark = useIsDark();
const place = useTemplateRef<HTMLElement>('place');
const { width, height } = useElementSize(place);
const small = computed(() => {
  const scale = width.value / PHONE;
  if (scale === 0) return undefined;
  return { width: `${PHONE}px`, height: `${height.value / scale}px`, transform: `scale(${scale})` };
});
const isDrawn = ref(false);
</script>

<template>
  <div ref="place" class="sample-frame" inert>
    <div v-if="small" class="sample-frame__card" :class="{ 'is-drawn': isDrawn }" :style="small">
      <StudyTemplateFrame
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
        still
        @shown="isDrawn = true"
        @failed="emit('failed')"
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
