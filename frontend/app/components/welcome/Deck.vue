<script setup lang="ts">
import { mdiArrowRight, mdiCheck } from '@mdi/js';
import { DEFAULT_NEW_PER_DAY } from '@brigadasos/nadeshiko-shared/study';
import type { DeckPart } from '~/utils/welcomeGoals';

/** Before the deck is made: what goes in it and why, and how the reviews will go. */
const props = defineProps<{
  name: string;
  parts: readonly DeckPart[];
  missed: number;
  made: boolean;
  /** They have been to the other apps already. */
  asked: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{ make: []; without: []; elsewhere: [] }>();
const { t } = useI18n();

const { sourceTitle, sourceFacts } = useStudySourceName();
/** Why each part is there, in a few words under its name. */
const ABOUT: Record<DeckPart['why'], string> = {
  hiragana: 'welcome.deck.kanaAbout',
  katakana: 'welcome.deck.katakanaAbout',
  show: 'welcome.deck.show',
  jlpt: 'welcome.deck.jlpt',
  common: 'welcome.deck.commonAbout',
};

/** What comes first is sounds, for whoever begins with them. */
const pace = computed(() =>
  t(props.parts[0]?.why === 'hiragana' ? 'welcome.deck.newCards' : 'welcome.deck.newWords', { count: DEFAULT_NEW_PER_DAY }),
);
/** How the reviews will go, from today on, in the colours Review gives a card at each of those times. */
const ladder = computed(() => [
  { when: t('welcome.deck.today'), what: pace.value, tone: 'new' },
  { when: t('welcome.deck.tomorrow'), what: t('welcome.deck.again'), tone: 'learn' },
  { when: t('welcome.deck.days'), what: t('welcome.deck.later'), tone: 'young' },
  { when: t('welcome.deck.month'), what: t('welcome.deck.yours'), tone: 'mature' },
]);

</script>

<template>
  <section class="deck-step">
    <h1 data-next tabindex="-1">{{ t('welcome.deck.title') }}</h1>
    <p>{{ t('welcome.deck.subtitle') }}</p>

    <div class="board">
      <div class="nd-study-box deck">
        <header class="deck-head">
          <b class="deck-name">{{ name }}</b>
          <span class="deck-pace">{{ pace }}</span>
        </header>
        <ol class="parts">
          <li v-for="(part, n) in parts" :key="n" class="part" :style="{ '--n': n }">
            <StudySourceCover :source="part.source" />
            <span class="part-text">
              <b class="part-title">{{ sourceTitle(part.source) }}</b>
              <small class="part-about"
                ><span v-for="fact in part.source.media ? sourceFacts(part.source) : []" :key="fact">{{ fact }}</span
                ><span>{{ t(ABOUT[part.why]) }}</span></small
              >
            </span>
          </li>
          <li v-if="missed" class="part" :style="{ '--n': parts.length }">
            <span class="mark" aria-hidden="true">{{ missed }}</span>
            <span class="part-text">
              <b class="part-title">{{ t('welcome.deck.missed', { count: missed }, missed) }}</b>
              <small class="part-about"><span>{{ t('welcome.deck.missedAbout', missed) }}</span></small>
            </span>
          </li>
        </ol>
      </div>

      <div class="side">
        <div class="nd-study-box box">
          <h2>{{ t('welcome.deck.how') }}</h2>
          <ol class="ladder">
            <li v-for="(rung, n) in ladder" :key="n" class="rung" :class="rung.tone" :style="{ '--n': n }">
              <span class="dot" aria-hidden="true"></span>
              <span>
                <b class="when">{{ rung.when }}</b>
                <small class="what">{{ rung.what }}</small>
              </span>
            </li>
          </ol>
          <p class="known">
            <UiBaseIcon :path="mdiCheck" size="16" />
            {{ t('welcome.deck.known') }}
          </p>
        </div>
      </div>
    </div>

    <footer>
      <button type="button" class="nd-btn nd-btn-accent go" :disabled="busy" @click="emit('make')">
        {{ made ? t('welcome.continue') : t('welcome.deck.make') }}
        <UiBaseIcon :path="mdiArrowRight" size="18" />
      </button>
      <span v-if="!made" class="ways-out">
        <button v-if="!asked" type="button" class="without" :disabled="busy" @click="emit('elsewhere')">
          {{ t('welcome.deck.elsewhere') }}
        </button>
        <button type="button" class="without" :disabled="busy" @click="emit('without')">
          {{ t('welcome.deck.without') }}
        </button>
      </span>
    </footer>
  </section>
</template>

<style scoped>
.deck-step > p {
  margin-top: 8px;
  color: var(--ink-muted);
  text-wrap: balance;
}
.board {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: 16px;
  margin-block: 28px 24px;
  text-align: start;
}
.side {
  display: grid;
  gap: 16px;
  align-content: start;
}
.deck,
.box {
  min-width: 0;
  overflow: hidden;
  animation: rise 420ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
.box {
  padding: 16px;
}
.side .box:first-child {
  animation-delay: 80ms;
}
h2 {
  margin: 0 0 12px;
  font-size: 15px;
  font-weight: 600;
}
/* As a deck row of Review: its name, and how many new words a day. */
.deck-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 12px;
  flex-wrap: wrap;
  padding: 14px 16px;
  border-bottom: 1px solid var(--line);
}
.deck-name {
  font-size: 17px;
  font-weight: 600;
}
.deck-pace {
  color: var(--study-new);
  font-size: 13px;
  font-weight: 600;
}
.parts > li + li {
  border-top: 1px solid var(--line);
}
/* As a source of a deck in Review: the cover, its name and what it is. */
.part {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr);
  align-items: center;
  gap: 16px;
  padding: 12px 16px;
  animation: rise 380ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
  animation-delay: calc(120ms + var(--n) * 70ms);
}
.mark {
  display: grid;
  width: 52px;
  aspect-ratio: 2 / 3;
  place-items: center;
  border-radius: 4px;
  background: var(--study-track);
  color: var(--ink-muted);
  font-size: 12px;
  font-weight: 600;
}
.part-text {
  display: grid;
  min-width: 0;
}
.part-title {
  font-size: 15px;
  font-weight: 600;
  line-height: 22px;
  overflow-wrap: anywhere;
}
.part-about {
  color: var(--ink-muted);
  font-size: 13px;
  line-height: 20px;
}
.part-about span + span::before {
  margin-inline: 5px;
  content: '·';
}
.ladder {
  display: grid;
  gap: 12px;
}
.rung {
  display: grid;
  grid-template-columns: 10px minmax(0, 1fr);
  gap: 12px;
  align-items: start;
  animation: rise 380ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
  animation-delay: calc(220ms + var(--n) * 90ms);
}
.dot {
  width: 10px;
  height: 10px;
  margin-top: 6px;
  border-radius: 999px;
  background: var(--tone);
}
.new {
  --tone: var(--study-new);
}
.learn {
  --tone: var(--study-learn);
}
.young {
  --tone: var(--study-young);
}
.mature {
  --tone: var(--study-mature);
}
.when {
  display: block;
  font-size: 14px;
  font-weight: 600;
}
.what {
  display: block;
  color: var(--ink-muted);
  font-size: 13px;
  line-height: 1.4;
}
.known {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
  color: var(--study-mature-ink);
  font-size: 13px;
  font-weight: 600;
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
  width: min(100%, 360px);
  min-height: 48px;
  font-size: 16px;
}
.ways-out {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0 8px;
}
.without {
  min-height: 44px;
  padding-inline: 12px;
  color: var(--ink-muted);
  font-size: 14px;
  font-weight: 600;
}
.without:hover {
  color: var(--ink);
}
section :disabled {
  opacity: 0.6;
}
@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
}
@media (max-width: 860px) {
  .board {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
