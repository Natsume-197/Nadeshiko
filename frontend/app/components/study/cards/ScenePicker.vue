<script setup lang="ts">
import { mdiCheck, mdiPause, mdiVolumeHigh } from '@mdi/js';
import { handleApiError } from '~/utils/apiError';
import {
  type OwnScene,
  shownScene,
  type ShownScene,
  studyApi,
  type StudyCard,
  type StudyScene,
} from '~/utils/study';
import { matchRuns } from '~/utils/tokenEnrichment';
import { sceneSource } from '~/utils/studyCardFace';

/** The scenes of a card's word, to choose the one it always shows. */
const props = defineProps<{
  open: boolean;
  card: StudyCard;
  /** The one it brought from another app, when it shows another. */
  own?: OwnScene | null;
  saving: boolean;
}>();
/** The scene to always show, `own` being the one it brought, or null for one of ours, a different one each time. */
const emit = defineEmits<{ close: []; choose: [scene: StudyScene | 'own' | null] }>();

/** Scenes the server sends at a time, and how many it takes as already shown. */
const PER_REQUEST = 6;
const MOST = 100;

const { t } = useI18n();
const { mediaName } = useMediaName();
const { shouldBlur } = useContentRating();
const { playing, play, stop } = useSceneAudio();

const scenes = shallowRef<StudyScene[]>([]);
const loading = ref(false);
const failed = ref(false);
const more = ref(false);
const heard = ref('');

const OWN = 'own';
/** What a row shows of a scene, whoever it is of. */
const lookOf = (shown: ShownScene | null) => ({
  runs: matchRuns(shown?.sentence?.content ?? '', 0, shown?.sentence?.matchSpans ?? []),
  picture: shown?.picture,
  sound: shown?.sound,
});
const rows = computed(() => {
  const own = props.card.own ?? props.own;
  const theirs = {
    ...lookOf(shownScene({ scene: null, own })),
    choice: OWN as typeof OWN,
    id: OWN,
    source: t('study.cards.scenes.own'),
    covered: false,
  };
  const ours = scenes.value.map((scene) => {
    const { segment } = scene;
    return {
      ...lookOf(shownScene({ scene })),
      choice: scene,
      id: segment.publicId,
      source: sceneSource(scene, { mediaName, t }, false),
      covered: shouldBlur(segment.contentRating),
    };
  });
  return own ? [theirs, ...ours] : ours;
});
/** The one that the card always shows, if there is one. */
const pinned = computed(() => {
  const { own, pinned, scene } = props.card;
  return own ? OWN : pinned ? scene?.segment.publicId : undefined;
});

async function load() {
  loading.value = true;
  failed.value = false;
  try {
    const shown = scenes.value.map((scene) => scene.segment.publicId);
    const found = (await studyApi.scenes(props.card.key, shown, 1, props.card.deck)).scenes;
    scenes.value = [...scenes.value, ...found].slice(0, MOST);
    more.value = found.length === PER_REQUEST && scenes.value.length < MOST;
  } catch (error) {
    failed.value = true;
    handleApiError('study:scenes-failed', error, { toastKey: false });
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.open,
  (open) => {
    stop();
    if (!open) return;
    scenes.value = props.card.scene ? [props.card.scene] : [];
    more.value = false;
    void load();
  },
);

function listen(id: string, url: string | null | undefined) {
  if (playing.value && heard.value === id) return stop();
  heard.value = id;
  play(url);
}
</script>

<template>
  <StudyWindow :open="open" :title="`${t('study.cards.scenes.title')} ${card.word.headword}`" data-testid="study-scenes" @close="emit('close')">
    <ul class="scenes">
      <li v-for="row in rows" :key="row.id" class="scenes__row" :class="{ 'ph-no-capture': row.id === OWN }" :data-testid="`study-scene-${row.id}`">
        <div class="scenes__picture">
          <img v-if="row.picture" :src="row.picture" alt="" loading="lazy" :class="{ 'is-covered': row.covered }" />
          <button v-if="row.sound" type="button" class="scenes__play" :class="{ 'is-playing': playing && heard === row.id }" :aria-label="t('segment.playAudio')" :title="t('segment.playAudio')" @click="listen(row.id, row.sound)">
            <UiBaseIcon :path="playing && heard === row.id ? mdiPause : mdiVolumeHigh" w="w-5" h="h-5" :size="19" />
          </button>
        </div>
        <div class="scenes__text">
          <p class="scenes__sentence nd-sentence-ja" lang="ja"><span v-for="(run, i) in row.runs" :key="i" :class="run.classes">{{ run.text }}</span></p>
          <p class="scenes__source">{{ row.source }}</p>
          <p v-if="row.id === pinned" class="scenes__pinned"><UiBaseIcon :path="mdiCheck" w="w-[18px]" h="h-[18px]" :size="18" />{{ t('study.cards.scenes.pinned') }}</p>
          <button v-else type="button" class="nd-btn nd-study-btn scenes__pin" :disabled="saving" data-testid="study-scene-pin" @click="emit('choose', row.choice)">{{ t('study.cards.scenes.pin') }}</button>
        </div>
      </li>
    </ul>
    <p v-if="failed" class="scenes__none" role="alert">
      {{ t('study.cards.scenes.failed') }}
      <button type="button" class="nd-btn nd-study-btn" @click="load">{{ t('study.review.retry') }}</button>
    </p>
    <span v-else-if="loading" class="nd-spinner scenes__spinner" role="status" :aria-label="t('study.loading')" />
    <p v-else-if="rows.length === 0" class="scenes__none">{{ t('study.review.noScene') }}</p>
    <button v-else-if="more" type="button" class="nd-btn nd-study-btn scenes__more" data-testid="study-scenes-more" @click="load">{{ t('study.cards.scenes.more') }}</button>
    <template v-if="pinned" #foot>
      <button type="button" class="nd-btn nd-study-btn" :disabled="saving" data-testid="study-scene-unpin" @click="emit('choose', null)">{{ t('study.cards.scenes.unpin') }}</button>
    </template>
  </StudyWindow>
</template>

<style scoped>
.scenes {
  display: grid;
  gap: 20px;
}

.scenes__row {
  display: grid;
  grid-template-columns: 208px minmax(0, 1fr);
  gap: 16px;
}

.scenes__picture {
  position: relative;
  align-self: start;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: 8px;
  background: var(--surface-hover);
}

.scenes__picture img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.scenes__picture .is-covered {
  filter: blur(12px);
  transform: scale(1.1);
}

.scenes__play {
  position: absolute;
  right: 6px;
  bottom: 6px;
  display: grid;
  width: 34px;
  height: 34px;
  place-items: center;
  border-radius: 8px;
  background: rgb(20 20 20 / 0.7);
  color: #fff;
}

.scenes__play:hover {
  background: #000;
}

.scenes__play::after {
  content: '';
  position: absolute;
  inset: -6px;
}

.scenes__sentence {
  font-size: 16px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.scenes__sentence .nd-word-hit {
  color: light-dark(#c92f32, #ff9d98);
}

.scenes__source {
  margin-top: 2px;
  font-size: 13px;
  color: var(--ink-muted);
}

.scenes__pin,
.scenes__pinned {
  height: 34px;
  margin-top: 8px;
  font-size: 13.5px;
}

.scenes__pinned {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  color: var(--study-due);
}

.scenes__none {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 32px 0;
  text-align: center;
  color: var(--ink-muted);
}

.scenes__spinner {
  display: block;
  margin: 32px auto;
}

.scenes__more {
  display: flex;
  height: 40px;
  margin: 20px auto 0;
}

@media (max-width: 640px) {
  .scenes__row {
    grid-template-columns: 132px minmax(0, 1fr);
    gap: 14px;
  }

  .scenes__pin {
    height: 38px;
  }
}
</style>
