<script setup lang="ts">
import { mdiEye, mdiEyeOff } from '@mdi/js';
import { sceneResult, type StudyCard } from '~/utils/study';

/** The picture of a card: the one its reader brought or, without that, the one of its scene. */
const props = defineProps<{
  card: Pick<StudyCard, 'scene' | 'own'>;
  /** Covered until the reader asks for it, whatever it shows. */
  covered?: boolean;
}>();

const { t } = useI18n();
const { mediaName } = useMediaName();
const { shouldBlur } = useContentRating();

const own = computed(() => props.card.own?.picture ?? null);
const scene = computed(() => (props.card.scene && !props.card.own ? sceneResult(props.card.scene) : null));
const url = computed(() => own.value ?? scene.value?.segment.urls.imageUrl ?? null);

const canCover = computed(
  () => props.covered || (scene.value !== null && shouldBlur(scene.value.segment.contentRating)),
);
const isShown = ref(false);
watch(url, () => {
  isShown.value = false;
});
const isCovered = computed(() => canCover.value && !isShown.value);
</script>

<template>
  <!-- What is theirs is not for whoever watches how the site is used. -->
  <figure v-if="url" class="card-picture" :class="{ 'is-own ph-no-capture': own, 'is-covered': isCovered }">
    <img
      :key="url"
      :src="url"
      :alt="scene ? t('mediaMetadata.screenshot', { media: mediaName(scene.media) }) : t('study.review.ownPicture')"
      draggable="false"
      data-testid="study-picture"
    />
    <button v-if="canCover" type="button" class="card-picture__cover" data-testid="study-picture-cover" @click.stop="isShown = !isShown">
      <UiBaseIcon :path="isCovered ? mdiEyeOff : mdiEye" w="w-3.5" h="h-3.5" size="14" />
      {{ isCovered ? t('segment.contentRatingShow') : t('segment.contentRatingHide') }}
    </button>
  </figure>
</template>

<style scoped>
.card-picture {
  position: relative;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background: var(--surface-hover);
}

.card-picture img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  user-select: none;
}

/* The reader's own have any size and proportions, and what they show can be at the edge. */
.card-picture.is-own {
  aspect-ratio: auto;
  background: none;
}

.card-picture.is-own img {
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: var(--picture-max, min(56dvh, 440px));
  margin-inline: auto;
}

.card-picture.is-covered img {
  filter: blur(20px);
  transform: scale(1.1);
}

.card-picture__cover {
  position: absolute;
  top: 8px;
  right: 8px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 8px;
  background: rgb(0 0 0 / 0.6);
  color: #fff;
  font-size: 12px;
}

/* 44 px for a finger. */
.card-picture__cover::after {
  content: '';
  position: absolute;
  inset: -7px;
}
</style>
