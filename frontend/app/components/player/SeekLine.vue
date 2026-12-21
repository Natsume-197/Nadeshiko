<script setup lang="ts">
defineProps<{
  /** 0..100 */
  progress: number;
}>();

const emit = defineEmits<{ seek: [fraction: number] }>();

const onClick = (event: MouseEvent) => {
  const target = event.currentTarget as HTMLElement | null;
  if (!target) return;
  const rect = target.getBoundingClientRect();
  emit('seek', (event.clientX - rect.left) / rect.width);
};
</script>

<template>
  <!-- Clipped by its own layer, not `overflow-hidden` on the card: the speed menu opens upward out of the card.
       A `rounded-t` on a 2px line scales to nothing. -->
  <div class="pointer-events-none absolute inset-0 z-10 overflow-hidden rounded-[inherit]">
    <!-- biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: pointer-only seeking; rewind and forward are the keyboard path -->
    <div class="group pointer-events-auto absolute inset-x-0 top-0 h-2 cursor-pointer" @click="onClick">
      <div class="h-0.5 bg-[var(--line-subtle)] transition-all group-hover:h-1.5">
        <div class="h-full bg-brand-solid transition-all ease-linear" :style="{ width: `${progress}%` }" />
      </div>
    </div>
  </div>
</template>
