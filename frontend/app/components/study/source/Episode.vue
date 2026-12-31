<script setup lang="ts">
import { mdiLinkVariant, mdiRestore } from '@mdi/js';
import type { SourceEpisodes, SourceName } from '@brigadasos/nadeshiko-shared/studyApi';
import type { SourceOptions } from '~/utils/study';
import { chooseEpisode, episodeAt, partTexts } from '~/utils/studyDecks';

/** The episode that a show is studied at, which is chosen by hand or follows their AniList or MyAnimeList. */
const props = defineProps<{ episodes: SourceEpisodes; options: SourceOptions; media: SourceName['media'] }>();
const emit = defineEmits<{ choose: [change: Pick<SourceOptions, 'episode' | 'listAt'>] }>();

const { t } = useI18n();
const localePath = useLocalePath();
const { state, load } = useTrackerSync();
onMounted(() => void load());

const now = computed({
  get: () => episodeAt(props.episodes, props.options),
  set: (value) => {
    if (value !== now.value) emit('choose', chooseEpisode(props.episodes, value));
  },
});
const list = computed(() => {
  const provider = state.value?.connection?.provider;
  return provider ? t(provider === 'MAL' ? 'study.source.byMal' : 'study.source.byAniList') : null;
});
</script>

<template>
  <div class="episode">
    <div class="episode__name">
      {{ t(partTexts(media).now) }}
      <template v-if="list && episodes.list !== null">
        <small v-if="now === episodes.list" data-testid="study-episode-list">{{ list }}</small>
        <button v-else type="button" class="episode__note" data-nd-keep-open data-testid="study-episode-back" @click="now = episodes.list">
          <UiBaseIcon :path="mdiRestore" w="w-[15px]" h="h-[15px]" :size="15" />{{ t('study.source.backTo', { list, number: episodes.list }) }}
        </button>
      </template>
      <!-- It opens apart: what they are changing is not saved yet. -->
      <NuxtLink v-else-if="state && !state.connection" :to="localePath('/user/connections')" target="_blank" class="episode__note" data-testid="study-episode-connect">
        <UiBaseIcon :path="mdiLinkVariant" w="w-[15px]" h="h-[15px]" :size="15" />{{ t('study.source.connect') }}
      </NuxtLink>
    </div>
    <StudyStepper v-model="now" :label="t(partTexts(media).now)" :min="episodes.first" :max="episodes.last" data-nd-keep-open data-testid="study-episode" />
  </div>
</template>

<style scoped>
.episode {
  display: flex;
  min-height: 39px;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.episode__name {
  min-width: 0;
  line-height: 1.45;
  color: var(--ink);
}

/* The same height, so that going from one to the other moves nothing. */
.episode__name small,
.episode__note {
  font-size: 13px;
  font-weight: 400;
  color: var(--ink-muted);
  display: flex;
  min-height: 22px;
  align-items: center;
  gap: 5px;
  line-height: 20px;
  text-align: start;
}

.episode__note:hover {
  color: var(--ink);
}
</style>
