<script setup lang="ts">
defineProps<{ src: string | null }>();

const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <CommonBaseModal
    :open="!!src"
    z-index-class="z-100"
    overlay-class="items-center justify-center bg-fixed-black/80"
    panel-class="flex items-center justify-center max-w-[90%] max-h-[90%]"
    :label="$t('searchpage.main.labels.zoomedImage')"
    @close="emit('close')"
  >
    <!-- biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: Escape and the backdrop close it too -->
    <img
      v-if="src"
      data-testid="zoomed-image"
      :src="src"
      alt=""
      class="max-w-full max-h-full object-contain cursor-zoom-out"
      @click="emit('close')"
    />
  </CommonBaseModal>
</template>
