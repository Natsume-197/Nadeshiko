<script setup lang="ts">
import { mdiArrowRight } from '@mdi/js';
import type { SourceName } from '@brigadasos/nadeshiko-shared/studyApi';
import { CATEGORY_LABEL_KEYS } from '~/utils/categories';

/** For whoever learns for anime: what they like to watch, from the same shows and search as a new deck in Review. The
 * words of the shows they choose come first; with none, the easiest one for them. */
const props = defineProps<{ shows: readonly SourceName[]; busy: boolean }>();
const emit = defineEmits<{ toggle: [source: SourceName]; next: [] }>();
const { t } = useI18n();

const kind = ref<'all' | 'ANIME' | 'JDRAMA'>('all');
const kinds = computed(() => [
  { value: 'all' as const, label: t('welcome.shows.all') },
  { value: 'ANIME' as const, label: t(CATEGORY_LABEL_KEYS.ANIME) },
  { value: 'JDRAMA' as const, label: t(CATEGORY_LABEL_KEYS.JDRAMA) },
]);
const has = (source: SourceName) => props.shows.some(({ media }) => media?.publicId === source.media?.publicId);
</script>

<template>
  <section class="shows-step">
    <h1 data-next tabindex="-1">{{ t('welcome.shows.title') }}</h1>
    <p>{{ t('welcome.shows.subtitle') }}</p>
    <div class="nd-study-box picker">
      <StudySegments v-model="kind" :options="kinds" :label="t('welcome.shows.kind')" class="kinds" />
      <StudyNewShows
        :has="has"
        :is-here="() => false"
        :from-zero="true"
        :category="kind === 'all' ? null : kind"
        @toggle="emit('toggle', $event)"
      />
    </div>
    <footer>
      <button type="button" class="nd-btn nd-btn-accent go" :disabled="busy" @click="emit('next')">
        {{ shows.length ? t('welcome.shows.chosen', { count: shows.length }, shows.length) : t('welcome.shows.easiest') }}
        <UiBaseIcon :path="mdiArrowRight" size="18" />
      </button>
    </footer>
  </section>
</template>

<style scoped>
.shows-step > p {
  margin-top: 6px;
  color: var(--ink-muted);
  text-wrap: balance;
}
.picker {
  /* As wide as lets two rows of shows fit in the window under the title, with the button, and no scrolling. */
  width: min(100%, max(560px, calc(2 * 100dvh - 1130px)));
  margin-inline: auto;
  margin-block: 22px 18px;
  padding: 16px;
  text-align: start;
}
.kinds {
  margin-bottom: 14px;
}
footer {
  display: grid;
  justify-items: center;
}
.go {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: min(100%, 360px);
  min-height: 50px;
  font-size: 16px;
}
</style>
