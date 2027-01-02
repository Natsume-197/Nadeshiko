<script setup lang="ts">
/** One of a few things that are told apart by more than a name. What goes in the slot goes with it. */
defineProps<{
  title: string;
  about?: string;
  chosen: boolean;
  group: string;
  /** Who it is for, at its end. */
  note?: string;
  /** It is the one for most people. */
  recommended?: boolean;
  /** One of some columns, where there is room for them. */
  tall?: boolean;
}>();
const emit = defineEmits<{ choose: [] }>();
</script>

<template>
  <div class="radio" :class="{ 'is-on': chosen, 'is-tall': tall }">
    <label class="radio__press">
      <input type="radio" :name="group" :checked="chosen" class="sr-only" @change="emit('choose')" />
      <i />
      <span><b>{{ title }}</b><small v-if="about">{{ about }}</small></span>
      <em v-if="note" :class="{ 'is-recommended': recommended }">{{ note }}</em>
    </label>
    <slot />
  </div>
</template>

<style scoped>
.radio {
  position: relative;
  display: flex;
  min-height: 66px;
  align-items: center;
  gap: 14px;
  padding: 10px 14px;
  border: 1px solid var(--line);
  border-radius: 8px;
}

.radio:hover {
  background: var(--surface-lift);
}

.radio.is-on {
  border-color: var(--ink);
}

.radio:has(input:focus-visible) {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: 2px;
}

.radio__press {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 14px;
  text-align: start;
  cursor: pointer;
}

/* Anywhere in the box. */
.radio__press::after {
  position: absolute;
  inset: 0;
  content: '';
}

.radio > :not(.radio__press) {
  position: relative;
  max-width: 50%;
}

.radio i {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  border: 1.5px solid var(--ink-faint);
  border-radius: 50%;
}

.radio.is-on i {
  border: 5.5px solid var(--ink);
}

.radio b {
  display: block;
  font-size: 15px;
  font-weight: 600;
  line-height: 22px;
}

.radio small {
  display: block;
  font-size: 13px;
  line-height: 20px;
  color: var(--ink-muted);
}

.radio em {
  margin-inline-start: auto;
  font-size: 13px;
  font-style: normal;
  /* The search and sentence pages underline every `em` of the site, and here it would look like a link. */
  text-decoration: none;
  line-height: 18px;
  text-align: end;
  color: var(--ink-muted);
}

.radio .is-recommended {
  font-weight: 600;
  color: var(--study-due);
}

@media (min-width: 641px) {
  .radio.is-tall {
    justify-content: center;
    padding: 52px 24px 44px;
    border-radius: 18px;
  }

  .is-tall .radio__press {
    flex: none;
    flex-direction: column;
    gap: 18px;
    text-align: center;
  }

  .is-tall i {
    position: absolute;
    top: 18px;
    right: 18px;
  }

  .is-tall b {
    font-size: 32px;
    line-height: 40px;
  }

  .is-tall small {
    margin-top: 6px;
    font-size: 16px;
    line-height: 24px;
  }

  .is-tall em {
    margin: 0;
    font-size: 15px;
    line-height: 22px;
  }
}

@media (max-width: 640px) {
  .radio {
    flex-wrap: wrap;
    border-color: transparent;
    border-radius: 16px;
    background: var(--study-panel);
  }

  .radio > :not(.radio__press) {
    max-width: 100%;
    flex-basis: 100%;
  }

  .radio :deep(.nd-study-select) {
    width: 100%;
    height: 44px;
    justify-content: space-between;
    padding-inline: 14px 10px;
    border-radius: 12px;
    background: var(--study-track);
    color: var(--ink);
  }
}
</style>
