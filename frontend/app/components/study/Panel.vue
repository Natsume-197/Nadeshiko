<script setup lang="ts">
/** A box of the study pages: its name, what is said beside it, what can be chosen in it, and what it holds. */
defineProps<{
  title?: string;
  /** What the mark of its chart that is pointed at says. */
  picked?: string | null;
}>();
const id = useId();
</script>

<template>
  <section class="nd-study-box panel" :aria-labelledby="title ? id : undefined">
    <header class="panel__head" :class="{ 'has-tools': $slots.tools, 'is-picked': picked }">
      <h2 v-if="title" :id="id">{{ title }}</h2>
      <slot name="name" />
      <p v-if="$slots.side" class="panel__side"><slot name="side" /></p>
      <p v-if="picked" class="panel__picked"><span v-for="(part, i) in picked.split(' · ')" :key="i">{{ i > 0 ? ` · ${part}` : part }}</span></p>
      <div v-if="$slots.tools" class="panel__tools"><slot name="tools" /></div>
    </header>
    <div class="panel__body"><slot /></div>
  </section>
</template>

<style scoped>
.panel {
  min-width: 0;
}

.panel__head {
  display: flex;
  min-height: 48px;
  align-items: center;
  gap: 12px;
  padding: 6px 20px 0;
}

.panel__head h2 {
  flex-shrink: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
}

.panel__side,
.panel__picked {
  min-width: 0;
  margin-inline-start: auto;
  overflow: hidden;
  font-size: 13px;
  line-height: 20px;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink-muted);
}

/* What has no room goes away whole. */
.panel__picked {
  display: flex;
  height: 20px;
  flex-wrap: wrap;
  justify-content: flex-end;
  white-space: pre;
}

.panel__tools {
  flex-shrink: 0;
  margin-inline: 0 -6px;
}

.panel__tools:not(p ~ div) {
  margin-inline-start: auto;
}

.panel__body {
  padding: 8px 20px 16px;
}

@media (min-width: 641px) {
  .is-picked > .panel__side {
    display: none;
  }
}

/* With things to choose there is no room beside its name: what is said goes under it. What a mark says takes its place,
   which the finger on the chart does not hide. */
@media (max-width: 640px) {
  .panel__head {
    position: relative;
    min-height: 40px;
    flex-wrap: wrap;
    justify-content: space-between;
    row-gap: 0;
    padding-top: 16px;
  }

  .panel__side {
    margin: 0;
  }

  .panel__head h2 {
    font-size: 17px;
  }

  .has-tools > .panel__side {
    order: 1;
    flex-basis: 100%;
  }

  .panel__tools {
    margin-inline-start: auto;
  }

  .is-picked.has-tools > h2,
  .is-picked.has-tools > :slotted(h2) {
    position: absolute;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
  }

  .panel__picked {
    height: 24px;
    flex: 1 1 0;
    justify-content: flex-start;
    margin: 0;
    font-size: 14px;
    line-height: 24px;
    color: var(--ink);
  }

  /* What it hides keeps its room, so that the chart does not move under the finger. */
  .is-picked:not(.has-tools) > .panel__picked {
    position: absolute;
    inset: 16px 20px auto;
  }

  .is-picked:not(.has-tools) > :is(h2, .panel__side),
  .is-picked:not(.has-tools) > :slotted(h2) {
    visibility: hidden;
  }

  .panel__body {
    padding: 16px 20px 20px;
  }
}
</style>
