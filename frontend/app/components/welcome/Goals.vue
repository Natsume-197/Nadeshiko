<script setup lang="ts">
import { mdiArrowRight, mdiCheck } from '@mdi/js';
import type { Welcome } from '@brigadasos/nadeshiko-shared/welcomeApi';
import { GOALS, type Goal } from '~/utils/welcomeGoals';

/** Why they learn, as cards to tap: each one says it with a picture of what it is, and more than one can be chosen. */
const props = defineProps<{ goals: readonly Goal[]; pool?: Welcome; busy: boolean }>();
const emit = defineEmits<{ toggle: [goal: Goal]; next: []; none: [] }>();
const { t } = useI18n();

/** A scene of the test, to say anime with anime. */
const scene = computed(() => props.pool?.words.find((word) => word.scene.image)?.scene);
const picked = (goal: Goal) => props.goals.includes(goal);
</script>

<template>
  <section class="goals-step narrow">
    <h1 data-next tabindex="-1">{{ t('welcome.goals.title') }}</h1>
    <p>{{ t('welcome.goals.subtitle') }}</p>
    <div class="goals">
      <button
        v-for="(goal, n) in GOALS"
        :key="goal"
        type="button"
        class="goal"
        :class="[goal, { picked: picked(goal) }]"
        :style="{ '--n': n }"
        :aria-pressed="picked(goal)"
        :disabled="busy"
        @click="emit('toggle', goal)"
      >
        <span class="picture" aria-hidden="true">
          <template v-if="goal === 'anime'">
            <img v-if="scene" :src="scene.image" alt="" class="still" />
            <span v-if="scene" lang="ja" class="subtitle">{{ scene.said }}</span>
            <span v-else lang="ja" class="subtitle alone">いただきます</span>
          </template>
          <span v-else-if="goal === 'jlpt'" class="levels">
            <i v-for="level in ['N5', 'N4', 'N3']" :key="level">{{ level }}</i>
          </span>
          <span v-else-if="goal === 'other'" lang="ja" class="subtitle alone">その他</span>
          <img v-else src="/logo-38d6e06a.webp" alt="" width="64" height="64" class="flower" />
        </span>
        <span class="name"
          >{{ t(`welcome.goals.${goal}`) }}<small>{{ t(`welcome.goals.${goal}Hint`) }}</small></span
        >
        <span class="check" aria-hidden="true"><UiBaseIcon :path="mdiCheck" size="16" /></span>
      </button>
    </div>
    <footer>
      <button type="button" class="go" :disabled="busy || !goals.length" @click="emit('next')">
        {{ t('welcome.goals.next') }}
        <span v-if="goals.length" :key="goals.length" class="count">{{ goals.length }}</span>
        <UiBaseIcon :path="mdiArrowRight" size="18" />
      </button>
      <button type="button" class="none" :disabled="busy" @click="emit('none')">{{ t('welcome.goals.none') }}</button>
    </footer>
  </section>
</template>

<style scoped>
.goals-step > p {
  margin-top: 6px;
  color: var(--ink-muted);
  text-wrap: balance;
}
/* One under another, as the levels after it. */
.goals {
  display: grid;
  gap: 10px;
  margin-block: 26px;
}
.goal {
  position: relative;
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
  padding: 8px 16px 8px 8px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
  text-align: start;
  animation: rise 420ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
  animation-delay: calc(60ms + var(--n) * 60ms);
  transition:
    border-color 150ms,
    background-color 150ms,
    transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
}
.goal:hover {
  border-color: color-mix(in srgb, var(--ink) 30%, transparent);
}
.goal:active {
  transform: scale(0.985);
}
.goal.picked {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 7%, var(--panel));
}
.picture {
  position: relative;
  display: grid;
  flex: none;
  place-items: center;
  width: 84px;
  height: 60px;
  overflow: hidden;
  border-radius: 10px;
  background: var(--background);
}
.name {
  flex: 1;
  min-width: 0;
  font-weight: 600;
  line-height: 1.35;
}
.name small {
  display: block;
  margin-top: 2px;
  color: var(--ink-muted);
  font-size: 14px;
  font-weight: 400;
}
.check {
  display: grid;
  flex: none;
  place-items: center;
  width: 24px;
  height: 24px;
  border: 2px solid var(--line);
  border-radius: 999px;
  color: transparent;
  transition:
    background-color 150ms,
    border-color 150ms,
    color 150ms;
}
.picked .check {
  border-color: var(--accent);
  background: var(--accent);
  color: #fff;
  animation: pop 320ms cubic-bezier(0.3, 1.6, 0.5, 1);
}
.still {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.subtitle {
  position: absolute;
  inset-inline: 4px;
  bottom: 4px;
  overflow: hidden;
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  text-align: center;
  text-overflow: ellipsis;
  text-shadow:
    0 0 3px #000,
    0 1px 2px #000;
  white-space: nowrap;
}
.subtitle.alone {
  position: static;
  color: var(--ink);
  text-shadow: none;
  font-size: 12px;
}
.levels {
  display: flex;
  gap: 2px;
}
.levels i {
  padding: 2px 3px;
  border-radius: 5px;
  background: color-mix(in srgb, var(--ink) 8%, transparent);
  color: var(--ink-muted);
  font-size: 9px;
  font-style: normal;
  font-weight: 700;
  transition:
    background-color 200ms,
    color 200ms,
    transform 200ms;
}
.picked .levels i:nth-child(2) {
  background: var(--accent);
  color: #fff;
  transform: translateY(-3px);
}
.flower {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  transition: transform 400ms cubic-bezier(0.3, 1.6, 0.5, 1);
}
.picked .flower {
  transform: rotate(14deg) scale(1.1);
}
footer {
  display: grid;
  justify-items: center;
  gap: 6px;
}
.go {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: 50px;
  border-radius: 12px;
  background: var(--accent);
  color: #fff;
  font-weight: 700;
  transition: opacity 150ms;
}
.go:disabled {
  opacity: 0.45;
  cursor: default;
}
.count {
  min-width: 22px;
  padding-inline: 6px;
  border-radius: 999px;
  background: #fff;
  color: var(--accent);
  font-size: 13px;
  line-height: 22px;
  animation: pop 320ms cubic-bezier(0.3, 1.6, 0.5, 1);
}
.none {
  min-height: 44px;
  padding-inline: 12px;
  color: var(--ink-muted);
  font-size: 14px;
  font-weight: 600;
}
.none:hover {
  color: var(--ink);
}
@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
}
@keyframes pop {
  0% {
    transform: scale(0.4);
  }
}
</style>
