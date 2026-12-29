<!-- The room of one of the charts while its days are on their way. -->
<template>
  <div class="nd-study-box chart-bones" aria-hidden="true" data-testid="study-chart-skeleton">
    <span class="nd-study-bone chart-bones__title" />
    <span class="nd-study-bone chart-bones__plot" />
  </div>
</template>

<style scoped>
.chart-bones {
  display: grid;
  height: 201px;
  grid-template-rows: auto minmax(0, 1fr);
  gap: 20px;
  padding: 20px;
}

.chart-bones__title {
  width: 120px;
  height: 16px;
}

.chart-bones__plot {
  height: auto;
  border-radius: 8px;
}

@media (max-width: 640px) {
  .chart-bones {
    height: 210px;
  }
}
</style>
