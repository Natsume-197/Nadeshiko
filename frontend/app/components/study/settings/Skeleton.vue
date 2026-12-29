<script setup lang="ts">
/** The settings before the reader's are known: their groups, with a line for each. */
const { t } = useI18n();

/** How many lines the first groups have. */
const GROUPS = [4, 3, 4, 3, 4];
</script>

<template>
  <div class="setting-bones" role="status" :aria-label="t('study.loading')" data-testid="study-settings-skeleton">
    <div v-for="(lines, i) in GROUPS" :key="i" class="setting-bones__group" aria-hidden="true">
      <div class="setting-bones__head"><span class="nd-study-bone" /></div>
      <div class="setting-bones__lines">
        <div v-for="n in lines" :key="n" class="setting-bones__line">
          <span class="nd-study-bone" />
          <span class="nd-study-bone" />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.setting-bones {
  display: grid;
  gap: 20px;
}

.setting-bones__group {
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--study-panel);
}

.setting-bones__head {
  display: flex;
  height: 60px;
  align-items: center;
  padding-inline: 20px;
}

.setting-bones__head > .nd-study-bone {
  width: 130px;
  height: 16px;
}

.setting-bones__line {
  display: flex;
  height: 60px;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding-inline: 20px;
  border-top: 1px solid var(--study-line);
}

.setting-bones__line > :first-child {
  width: 34%;
}

.setting-bones__line > :last-child {
  width: 84px;
}

/* The name goes over the box. */
@media (max-width: 640px) {
  .setting-bones {
    gap: 26px;
  }

  .setting-bones__group {
    border: 0;
    border-radius: 0;
    background: none;
  }

  .setting-bones__head {
    height: 31px;
    align-items: flex-start;
    padding: 4px 4px 0;
  }

  .setting-bones__head > .nd-study-bone {
    width: 100px;
    height: 13px;
  }

  .setting-bones__lines {
    overflow: hidden;
    border-radius: 16px;
    background: var(--study-panel);
  }

  .setting-bones__line {
    padding-inline: 16px;
  }

  .setting-bones__line:first-child {
    border-top: 0;
  }

  .setting-bones__line > :first-child {
    width: 48%;
  }
}
</style>
