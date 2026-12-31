<!-- The room of the day while its numbers are on their way. -->
<template>
  <div class="nd-study-box day-bones" aria-hidden="true" data-testid="study-day-skeleton">
    <span class="nd-study-bone day-bones__title" />
    <span class="day-bones__ring" />
    <span class="day-bones__says">
      <span v-for="n in 3" :key="n" class="nd-study-bone" />
    </span>
    <span class="nd-study-bone day-bones__go" />
    <span class="nd-study-bone day-bones__studied" />
  </div>
</template>

<style scoped>
.day-bones {
  display: flex;
  height: 134px;
  align-items: center;
  gap: 32px;
  padding: 18px 24px;
}

.day-bones__title,
.day-bones__studied {
  display: none;
}

.day-bones__ring {
  width: 96px;
  height: 96px;
  flex-shrink: 0;
  border: 6px solid var(--study-track);
  border-radius: 50%;
}

.day-bones__says {
  display: grid;
  min-width: 0;
  flex: 1;
  gap: 14px;
}

.day-bones__says > :first-child {
  width: 45%;
}

.day-bones__says > :nth-child(2) {
  width: 70%;
}

/* On a phone there is one for each kind of card. */
.day-bones__says > :last-child {
  display: none;
}

.day-bones__go {
  width: 200px;
  height: 44px;
  flex-shrink: 0;
  border-radius: 8px;
}

@media (min-width: 641px) and (max-width: 760px) {
  .day-bones__go {
    width: 150px;
  }
}

@media (max-width: 640px) {
  .day-bones {
    display: grid;
    height: 310px;
    grid-template-columns: auto minmax(0, 1fr);
    align-content: start;
    gap: 20px 28px;
    padding: 20px;
  }

  .day-bones__title {
    display: block;
    width: 60px;
    height: 16px;
    grid-column: 1 / -1;
  }

  .day-bones__studied {
    display: block;
    width: 75%;
    grid-column: 1 / -1;
    justify-self: center;
  }

  .day-bones__ring {
    width: 112px;
    height: 112px;
  }

  .day-bones__says {
    gap: 20px;
  }

  .day-bones__says > :nth-child(n) {
    display: block;
    width: 100px;
  }

  .day-bones__go {
    width: 100%;
    height: 50px;
    grid-column: 1 / -1;
    border-radius: 12px;
  }
}
</style>
