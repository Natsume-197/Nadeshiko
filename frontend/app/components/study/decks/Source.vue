<script setup lang="ts">
import type { SourceOptions, StudySource } from '~/utils/study';
import { mediaBrowsePath } from '~/utils/routes';
import { episodesOf, partTexts, shareDone, toGo, wordsPath } from '~/utils/studyDecks';

/** A source of a deck: what it is, and how far its words are. */
const props = defineProps<{
  source: StudySource;
  /** Where it stands among the ones that come in order, which can be put in another. */
  place: { at: number; of: number } | null;
  busy: boolean;
  /** They have Plus. */
  plus: boolean;
}>();
const emit = defineEmits<{ settings: []; active: [active: boolean]; move: [to: number]; remove: []; episode: [change: Pick<SourceOptions, 'episode' | 'listAt'>] }>();

const { t } = useI18n();
const { formatNumber, formatPercent } = useFormat();
const localePath = useLocalePath();
const { kanaRead, sourceTitle, sourcePart, sourceName, sourceFacts } = useStudySourceName();

const name = computed(() => sourceName(props.source));
const done = computed(() => formatPercent(Math.round(shareDone(props.source.words) * 100) / 100));
/** A show opens its own page, and the rest their words. */
const to = computed(() => {
  const { media, episode } = props.source;
  if (!media) return localePath(wordsPath(props.source));
  return localePath(mediaBrowsePath(media, media.film ? null : episode));
});
/** The one they are at, when they go one at a time. Its words are the ones that are counted here. */
const episode = computed(() => {
  const now = episodesOf(props.source, props.plus)?.now;
  return now === undefined ? null : t(partTexts(props.source.media).one, { number: now });
});
const facts = computed(() => {
  if (props.source.kana) return [kanaRead(props.source.kana)];
  const { all, total } = props.source.words;
  const [count, whole] = [formatNumber(total), formatNumber(all)];
  const words =
    total < all ? t('study.source.wordsOf', { count, all: whole }, all) : t('study.words', { count }, total);
  const [kind, ...length] = sourceFacts(props.source);
  return [kind, ...(episode.value ? [episode.value] : length), words];
});
const counts = computed(() => {
  const { known, mature, young, out } = props.source.words;
  const left = toGo(props.source.words);
  return [
    { id: 'mature', text: t('study.source.mature', { count: formatNumber(mature) }, mature) },
    ...(young > 0 ? [{ id: 'young', text: t('study.source.young', { count: formatNumber(young) }, young) }] : []),
    ...(known > 0 ? [{ id: 'known', text: t('study.source.known', { count: formatNumber(known) }, known) }] : []),
    ...(out > 0 ? [{ id: 'out', text: t('study.source.out', { count: formatNumber(out) }, out) }] : []),
    ...(left > 0 ? [{ id: 'left', text: t('study.source.toGo', { count: formatNumber(left) }, left) }] : []),
  ];
});
</script>

<template>
  <li class="source" :class="{ 'is-paused': !source.active }" :data-drag="place ? '' : undefined" :data-testid="`study-source-${source.id}`">
    <NuxtLink :to="to" tabindex="-1" aria-hidden="true" class="source__cover" draggable="false"><StudySourceCover :source="source" /></NuxtLink>
    <div class="source__what">
      <p class="source__name">
        <NuxtLink :to="to" draggable="false">{{ sourceTitle(source) }}</NuxtLink>
        <template v-if="sourcePart(source)"> · {{ sourcePart(source) }}</template>
        <span v-if="!source.active" class="source__tag">{{ t('study.source.paused') }}</span>
      </p>
      <p class="source__facts"><span><span v-for="fact in facts" :key="fact" :class="{ 'is-episode': fact === episode }">{{ fact }}</span></span><strong v-if="!source.kana">{{ done }}</strong></p>
      <StudySourceBar v-if="source.kana" :total="source.kana.total" :mature="0" :young="source.kana.learned" class="source__bar" />
      <StudySourceBar v-else :total="source.words.total" :mature="source.words.mature" :young="source.words.young" :rest="source.words.known + source.words.out" class="source__bar" />
      <p v-if="!source.kana" class="source__counts"><span v-for="{ id, text } in counts" :key="id" :class="`is-${id}`">{{ text }}</span></p>
    </div>
    <StudyDecksSourceMenu
      :source="source"
      :name="name"
      :place="place"
      :busy="busy"
      :plus="plus"
      class="source__menu"
      @settings="emit('settings')"
      @active="emit('active', $event)"
      @move="emit('move', $event)"
      @remove="emit('remove')"
      @episode="emit('episode', $event)"
    />
  </li>
</template>

<style scoped>
.source {
  position: relative;
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) 32px;
  align-items: center;
  gap: 0 16px;
  padding: 12px 14px 12px 52px;
  background: var(--study-panel);
}

.source[data-dragged] {
  z-index: 1;
  box-shadow: 0 6px 20px rgb(0 0 0 / 0.35);
}

.source[data-dragged],
.source[data-dragged] :is(a, button) {
  cursor: grabbing;
}

.is-paused :is(.source__cover, .source__facts, .source__bar, .source__counts, .source__name a) {
  opacity: 0.55;
}

.source__name {
  font-size: 15px;
  font-weight: 600;
  line-height: 22px;
  overflow-wrap: anywhere;
}

.source__name a:hover,
.source__cover:hover + .source__what .source__name a {
  text-decoration: underline;
  text-decoration-thickness: 1px;
  text-underline-offset: 3px;
}

.source__tag {
  display: inline-block;
  margin-inline-start: 8px;
  padding: 1px 7px;
  border: 1px solid var(--line);
  border-radius: 5px;
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
  vertical-align: 1px;
  color: var(--ink-muted);
}

.source__facts,
.source__counts {
  display: flex;
  justify-content: space-between;
  gap: 0 14px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  line-height: 20px;
  color: var(--ink-muted);
}

.source__facts span + span::before {
  margin-inline: 5px;
  content: '·';
}

.source__facts strong {
  font-weight: 600;
  color: var(--ink);
}

.source__bar {
  margin-block: 6px;
}

.source__counts {
  flex-wrap: wrap;
  justify-content: flex-start;
}

.is-mature {
  color: var(--study-mature-ink);
}

.is-young {
  color: var(--study-due);
}

@media (max-width: 640px) {
  .source {
    grid-template-columns: 52px minmax(0, 1fr) 34px;
    gap: 0 12px;
    padding: 10px 6px 10px 20px;
    -webkit-touch-callout: none;
    user-select: none;
  }

  .source__what {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    column-gap: 12px;
  }

  .source__name,
  .source__counts {
    grid-column: 1 / -1;
  }

  .source__name {
    font-weight: 500;
    line-height: 21px;
  }

  .source__facts {
    order: 1;
  }

  .source__facts > span > span:not(.is-episode) {
    display: none;
  }

  .source__facts .is-episode::before {
    content: none;
  }

  .source__bar {
    margin-block: 10px 9px;
  }

  .source__counts {
    order: 2;
    column-gap: 10px;
    font-size: 12.5px;
    line-height: 18px;
  }
}

@media (max-width: 350px) {
  .source__counts .is-young {
    display: none;
  }
}
</style>
