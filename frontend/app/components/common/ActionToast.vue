<script setup lang="ts">
/** What a quiet toast shows: what has been done, and what can follow it, such as taking it back. */
defineProps<{ message: string; action?: string }>();
const emit = defineEmits<{ action: [] }>();
</script>

<template>
  <span class="action-toast">
    <span>{{ message }}</span>
    <button v-if="action" type="button" data-testid="toast-action" @click.stop="emit('action')">{{ action }}</button>
  </span>
</template>

<style scoped>
.action-toast {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  font-size: 14px;
  line-height: 20px;
}

.action-toast > :only-child {
  padding-right: 8px;
}

.action-toast button {
  flex-shrink: 0;
  padding: 5px 10px;
  border-radius: 6px;
  font-weight: 600;
}

.action-toast button:hover {
  background: var(--surface-hover);
}
</style>
