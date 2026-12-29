<script setup lang="ts">
import { mdiChevronRight } from '@mdi/js';
import { appIcon } from '~/utils/welcome';

/** For whoever studies with something else: Anki, which goes on with Nadeshiko, or another app, whose words they bring.
 * Past N5 it is asked before the deck; before that, it is the way out of it. Whoever says Anki is asked what they want
 * to do with it, with the same ways as in Review. */
const props = defineProps<{
  /** Asked before the deck, so "no" is an answer, and the deck comes after it. */
  asked: boolean;
  /** They come back to what they said about Anki. */
  anki: boolean;
  busy: boolean;
}>();
const emit = defineEmits<{ choose: [choice: 'here' | 'anki' | 'other']; words: []; file: []; next: [] }>();
const { t } = useI18n();

const view = ref<'apps' | 'anki' | 'sync'>(props.anki ? 'anki' : 'apps');
function choose(choice: 'here' | 'anki' | 'other') {
  emit('choose', choice);
  if (choice === 'anki') view.value = 'anki';
}

/** The decks that they review here and there are chosen on this page, so that Review does not ask the same again. */
const sync = useTemplateRef<{ step: string; chosen: string[]; busy: boolean; bring: () => Promise<string[]> }>('sync');
const bringing = ref(false);
async function bring() {
  bringing.value = true;
  try {
    await sync.value?.bring();
  } finally {
    bringing.value = false;
  }
  emit('next');
}

defineExpose({
  /** The arrow back, from their decks to the ways. Answers whether it was here that it had to go back. */
  back(): boolean {
    if (view.value !== 'sync') return false;
    if (!bringing.value) view.value = 'anki';
    return true;
  },
});
</script>

<template>
  <section v-if="view === 'apps'" class="elsewhere">
    <h1 data-next tabindex="-1">{{ t(asked ? 'welcome.elsewhere.asked' : 'welcome.elsewhere.title') }}</h1>
    <p>{{ t('welcome.elsewhere.subtitle') }}</p>
    <div class="choices">
      <button v-if="asked" type="button" class="choice" :disabled="busy" @click="choose('here')">
        <span class="picture"><img src="/logo-38d6e06a.webp" alt="" width="40" height="40" /></span>
        <span class="caption">{{ t('welcome.elsewhere.here') }}<small>{{ t('welcome.elsewhere.hereHint') }}</small></span>
        <UiBaseIcon :path="mdiChevronRight" size="20" class="chevron" />
      </button>
      <button type="button" class="choice" :disabled="busy" @click="choose('anki')">
        <span class="picture"><img :src="appIcon('anki')" alt="" width="44" height="44" /></span>
        <span class="caption">Anki<small>{{ t('welcome.elsewhere.ankiHint') }}</small></span>
        <UiBaseIcon :path="mdiChevronRight" size="20" class="chevron" />
      </button>
      <button type="button" class="choice" :disabled="busy" @click="choose('other')">
        <span class="picture apps">
          <img v-for="id in ['wanikani', 'jpdb', 'jiten'] as const" :key="id" :src="appIcon(id)" alt="" width="20" height="20" />
        </span>
        <span class="caption">{{ t('welcome.elsewhere.other') }}<small>{{ t('welcome.elsewhere.otherHint') }}</small></span>
        <UiBaseIcon :path="mdiChevronRight" size="20" class="chevron" />
      </button>
    </div>
  </section>

  <section v-else-if="view === 'anki'" class="elsewhere">
    <img :src="appIcon('anki')" width="60" height="60" alt="" class="icon" />
    <h1 data-next tabindex="-1">{{ t('study.new.anki.title') }}</h1>
    <StudyNewAnki class="choices ways" @words="emit('words')" @sync="view = 'sync'" @file="emit('file')" />
    <p>{{ t('welcome.elsewhere.sentences') }}</p>
  </section>

  <section v-else class="elsewhere">
    <img :src="appIcon('anki')" width="60" height="60" alt="" class="icon" />
    <h1 data-next tabindex="-1">{{ t(sync?.step === 'connect' ? 'study.new.titles.connect' : 'study.new.titles.sync') }}</h1>
    <StudyNewSync ref="sync" class="choices" />
    <footer>
      <button v-if="sync?.step === 'choose'" type="button" class="go" :disabled="busy || bringing || !sync.chosen.length" @click="bring">
        {{ sync.chosen.length > 1 ? t('study.new.addDecks', { count: sync.chosen.length }, sync.chosen.length) : t('study.new.addDeck') }}
      </button>
      <p v-else-if="sync?.step === 'connect' || sync?.step === 'reading'" class="waiting" role="status">
        <span class="nd-spinner" aria-hidden="true" />{{ t('study.new.connect.waiting') }}
      </p>
      <button type="button" class="leave" :disabled="busy || bringing" @click="emit('next')">{{ t('welcome.elsewhere.later') }}</button>
    </footer>
  </section>
</template>

<style scoped>
.elsewhere > p {
  margin-top: 6px;
  color: var(--ink-muted);
  text-wrap: balance;
}
.choices {
  display: grid;
  gap: 10px;
  margin-block: 26px;
  text-align: start;
}
.choice {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 16px 12px 12px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
  animation: rise 400ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
  animation-delay: calc(60ms + var(--n, 0) * 70ms);
}
.choice {
  width: 100%;
  min-height: 72px;
  transition:
    border-color 150ms,
    transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
}
.choice:nth-child(2) {
  --n: 1;
}
.choice:nth-child(3) {
  --n: 2;
}
.choice:hover {
  border-color: color-mix(in srgb, var(--ink) 30%, transparent);
}
.choice:active {
  transform: scale(0.985);
}
.picture {
  display: grid;
  flex: none;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 12px;
}
.picture img {
  border-radius: 24%;
}
.apps {
  grid-template-columns: auto auto;
  gap: 3px;
}
.icon {
  margin: 0 auto 16px;
  border-radius: 24%;
}
/* The ways of Review, in the rows of the other steps. */
.ways :deep(.way) {
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
  animation: rise 400ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
.ways :deep(.way:nth-child(2)) {
  animation-delay: 70ms;
}
.ways :deep(.way:nth-child(3)) {
  animation-delay: 140ms;
}
.ways :deep(.way:hover) {
  border-color: color-mix(in srgb, var(--ink) 30%, transparent);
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
.leave {
  display: block;
  margin: 8px auto 0;
  padding: 6px 12px;
  color: var(--ink-muted);
  font-size: 14px;
  font-weight: 600;
}
.leave:hover {
  color: var(--ink);
}
.waiting {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--ink-muted);
}
.caption {
  display: grid;
  flex: 1;
  min-width: 0;
  font-weight: 600;
  line-height: 1.35;
}
.caption small {
  margin-top: 2px;
  color: var(--ink-muted);
  font-size: 14px;
  font-weight: 400;
}
.chevron {
  flex: none;
  color: var(--ink-muted);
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
</style>
