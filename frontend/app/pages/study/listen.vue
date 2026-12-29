<script setup lang="ts">
import { mdiPause, mdiPlay, mdiVolumeHigh } from '@mdi/js';
import { useScenesPerWord } from '~/composables/useScenesPerWord';
import { usePlayerStore } from '~/stores/player';
import { posthog } from '~/utils/posthogClient';
import {
  clipLengths,
  fetchListenList,
  isSamePlaylist,
  LISTEN_WORDS,
  type ListenWords,
  listenMinutes,
  listenPlaylist,
  MOST_WORDS,
  SCENES_PER_WORD,
  type ScenesPerWord,
} from '~/utils/studyListen';
import { glossLanguageFor } from '~/utils/wordCard';

definePageMeta({
  robots: false,
  middleware: ['study-reader', 'locale-preference'],
});

const { t, locale } = useI18n();
const { formatNumber } = useFormat();
const route = useRoute();
const router = useRouter();
const localePath = useLocalePath();
const account = userStore();
const player = usePlayerStore();

useSeoMeta({ title: () => `${t('study.listen.title')} · ${t('study.title')}` });

const which = computed<ListenWords>({
  get: () => LISTEN_WORDS.find((words) => words === route.query.words) ?? LISTEN_WORDS[0],
  set: (words) => void router.replace({ query: words === LISTEN_WORDS[0] ? {} : { words } }),
});
const {
  data: list,
  loading,
  failed,
  load,
  clear,
} = useStatsRequest('study:listen-failed', async (signal) => {
  const asked = which.value;
  return { ...(await fetchListenList(asked, glossLanguageFor(locale.value), signal)), which: asked };
});
onMounted(load);
watch(which, load);
watch(
  () => account.userId,
  (id) => {
    clear();
    if (id) void load();
    else void router.replace(localePath('/study'));
  },
);

const lists = computed(() =>
  LISTEN_WORDS.map((value) => ({
    value,
    label: t(`study.listen.which.${value === 'today' && list.value?.isToday === false ? 'last' : value}`),
  })),
);
const perWord = useScenesPerWord();
const playlistOf = (scenes: ScenesPerWord) => (list.value ? listenPlaylist(list.value, scenes) : []);
const lengthOf = (scenes: ScenesPerWord) =>
  t('study.minutes', { count: listenMinutes(clipLengths(playlistOf(scenes)), player.handsFree, player.playbackRate) });
const lengths = computed(() => SCENES_PER_WORD.map((value) => ({ value, label: `${value}`, about: lengthOf(value) })));

const isCut = computed(() => (list.value?.total ?? 0) > MOST_WORDS);
const heading = computed(() => {
  const { words = [], total = 0 } = list.value ?? {};
  const count = formatNumber(words.length);
  const name = isCut.value
    ? t('study.listen.first', { count, total: formatNumber(total) })
    : t('study.words', { count }, words.length);
  return `${name} · ${lengthOf(perWord.value)}`;
});
const silent = computed(() => (list.value && !isCut.value ? list.value.total - list.value.words.length : 0));

const playlist = computed(() => playlistOf(perWord.value));
/** The player has this list, playing or not. */
const isOn = computed(() => player.isHandsFree && isSamePlaylist(player.playlist, playlist.value));
const isPlaying = computed(() => isOn.value && player.isPlaying);
const heard = computed(() => (isOn.value ? player.currentResult : null));

function listenFrom(index: number) {
  if (isOn.value) return player.playAt(index);
  posthog.capture('study_listen_started', {
    words: list.value?.words.length,
    scenes: perWord.value,
    which: list.value?.which,
  });
  player.setPlaylist(playlist.value, index, 'handsFree');
}
const readingOf = ({ headword, reading }: { headword: string; reading: string | null }) => (reading === headword ? null : reading);
const listenTo = (key: string) => listenFrom(playlist.value.findIndex(({ studiedWord }) => studiedWord?.key === key));
</script>

<template>
  <StudyArea :page="t('study.listen.title')" titled>
    <p class="listen__about">{{ t('study.listen.about') }}</p>

    <div class="nd-study-box listen__choices">
      <StudyLine :name="t('study.listen.which.label')">
        <StudySelect v-model="which" :options="lists" :name="t('study.listen.which.label')" test-id="study-listen-which" />
      </StudyLine>
      <StudyLine v-if="list && list.words.length > 0" :name="t('study.listen.scenes')">
        <StudySelect v-model="perWord" :options="lengths" :name="t('study.listen.scenes')" test-id="study-listen-scenes" />
      </StudyLine>
    </div>

    <StudyStatsRetry v-if="failed" @retry="load" />
    <div v-else-if="!list" class="listen__wait"><span class="nd-spinner" role="status" :aria-label="t('study.loading')" /></div>
    <div v-else-if="list.words.length === 0" class="listen__wait" data-testid="study-listen-empty">
      <p>{{ list.total > 0 ? t('study.listen.silent', { count: formatNumber(list.total) }, list.total) : t(`study.listen.none.${list.which}`) }}</p>
      <NuxtLink v-if="list.which === 'today' && list.total === 0" :to="localePath('/study')" class="nd-btn nd-study-btn">{{ t('study.today.start') }}</NuxtLink>
    </div>
    <StudyGroup v-else page :title="heading" class="listen" :class="{ 'is-outdated': loading }" :aria-busy="loading">
      <template #side>
        <button
          type="button"
          class="nd-btn-accent listen__start"
          :disabled="loading"
          data-testid="study-listen-start"
          @click="isOn ? player.togglePlay() : listenFrom(0)"
        >
          <UiBaseIcon :path="isPlaying ? mdiPause : mdiPlay" w="w-5" h="h-5" :size="20" />
          {{ isPlaying ? t('player.controls.pause') : t('study.listen.start') }}
        </button>
      </template>
      <ol>
        <li v-for="word in list.words" :id="word.key === heard?.studiedWord?.key ? heard.segment.publicId : undefined" :key="word.key">
          <button
            type="button"
            class="listen__word"
            :aria-current="word.key === heard?.studiedWord?.key || undefined"
            :disabled="loading"
            :data-testid="`study-listen-${word.key}`"
            @click="listenTo(word.key)"
          >
            <span lang="ja"><b>{{ word.headword }}</b><small v-if="readingOf(word)">{{ readingOf(word) }}</small></span>
            <span>{{ word.meaning }}</span>
            <UiBaseIcon v-if="word.key === heard?.studiedWord?.key" :path="mdiVolumeHigh" w="w-5" h="h-5" :size="20" />
          </button>
        </li>
      </ol>
      <p v-if="silent > 0" class="listen__silent">{{ t('study.listen.silent', { count: silent }, silent) }}</p>
    </StudyGroup>
  </StudyArea>
</template>

<style scoped>
.listen__about {
  max-width: 70ch;
  margin-top: 4px;
  font-size: 14px;
  line-height: 1.55;
  color: var(--ink-muted);
}

.listen__choices {
  margin-block: 20px;
}

.listen__choices > :deep(.study-line:first-child) {
  border-top: 0;
}

.listen__wait {
  display: grid;
  max-width: 44ch;
  justify-items: center;
  gap: 14px;
  margin-inline: auto;
  padding: 56px 0;
  text-align: center;
  color: var(--ink-muted);
}

.listen__wait .nd-btn {
  height: 40px;
  padding-inline: 18px;
  border-radius: 10px;
}

.is-outdated {
  opacity: 0.55;
  transition: opacity 0.15s ease 0.25s;
}

.listen__start {
  height: 40px;
  gap: 6px;
  padding-inline: 14px 20px;
  border-radius: 10px;
  font-size: 15px;
}

.listen li {
  border-top: 1px solid var(--study-line);
}

.listen__word {
  display: grid;
  width: 100%;
  min-height: 48px;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr) 20px;
  align-items: center;
  gap: 0 20px;
  padding-inline: 20px;
  font-size: 14px;
  text-align: start;
  color: var(--accent);
}

.listen__word:hover {
  background: var(--surface-hover);
}

.listen__word[aria-current] {
  background: var(--surface-lift);
}

.listen__word:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: -2px;
}

.listen__word > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink);
}

.listen__word b {
  font-size: 18px;
  font-weight: 600;
}

.listen__word small {
  margin-inline-start: 10px;
  font-size: 13px;
  color: var(--ink-faint);
}

.listen__silent {
  padding: 14px 20px;
  border-top: 1px solid var(--study-line);
  font-size: 13px;
  color: var(--ink-muted);
}

@media (max-width: 720px) {
  .listen__word {
    grid-template-columns: minmax(0, 1fr) 20px;
    gap: 2px 12px;
    padding-block: 9px 10px;
  }

  .listen__word > span + span {
    grid-row: 2;
    color: var(--ink-muted);
  }

  .listen__word > :nth-child(3) {
    grid-area: 1 / 2 / span 2;
  }
}

@media (max-width: 640px) {
  .listen__choices > :deep(.study-line + .study-line) {
    border-top: 1px solid var(--study-line);
  }

  .listen li:first-child {
    border-top: 0;
  }

  .listen__word,
  .listen__silent {
    padding-inline: 16px;
  }

  .listen__word b {
    font-size: 19px;
    font-weight: 500;
  }

  .listen :deep(.study-group__head) {
    align-items: center;
  }
}
</style>
