<template>
  <div class="import-foot"><slot /></div>
</template>

<style scoped>
/* What ends a step, over the edge of its box. */
.import-foot {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 20px;
  border-top: 1px solid var(--study-line);
}

.import-foot > :deep(*) {
  height: 40px;
  padding-inline: 18px;
  border-radius: 10px;
  font-size: 14px;
}

@media (max-width: 640px) {
  .import-foot {
    padding-inline: 16px;
  }

  .import-foot > :deep(*) {
    height: 46px;
    flex: 1 0 auto;
    font-size: 15px;
  }
}
</style>
