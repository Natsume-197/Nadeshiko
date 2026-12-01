<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    visible: boolean;
    title: string;
    description: string;
    confirmLabel?: string;
    confirmClass?: string;
    /** Raise it when confirming from inside another modal (a drawer sits at `z-[60]`). */
    zIndexClass?: string;
  }>(),
  {
    confirmLabel: undefined,
    confirmClass: 'bg-red-600 text-on-accent hover:bg-red-500',
    zIndexClass: 'z-50',
  },
);

const emit = defineEmits<{
  confirm: [];
  cancel: [];
}>();

const { t } = useI18n();

// Resolved here rather than as a prop default: prop defaults are evaluated
// outside setup scope, where `t` is not available.
const resolvedConfirmLabel = computed(() => props.confirmLabel ?? t('common.confirm'));
</script>

<template>
  <CommonBaseModal
    :open="visible"
    :z-index-class="zIndexClass"
    overlay-class="items-center justify-center bg-fixed-black/60"
    panel-class="bg-background border border-hairline rounded-xl p-6 w-full max-w-sm"
    :label="title"
    @close="emit('cancel')"
  >
    <h3 class="text-base font-semibold text-ink mb-2">{{ title }}</h3>
    <p class="text-sm text-ink-muted mb-5">
      <slot>{{ description }}</slot>
    </p>
    <div class="flex justify-end gap-2">
      <button type="button"
        class="px-4 py-2 text-sm rounded-lg bg-surface-hover text-ink hover:bg-lift-strong"
        @click="emit('cancel')"
      >
        {{ t('common.cancel') }}
      </button>
      <button type="button"
        class="px-4 py-2 text-sm rounded-lg"
        :class="confirmClass"
        @click="emit('confirm')"
      >
        {{ resolvedConfirmLabel }}
      </button>
    </div>
  </CommonBaseModal>
</template>
