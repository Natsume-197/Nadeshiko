<script setup lang="ts">
import { mdiSchool, mdiShape, mdiTrendingUp } from '@mdi/js';
import { COMMON_LISTS, JLPT_LISTS, STARTER_LIST, THEME_LISTS } from '@brigadasos/nadeshiko-shared/studyApi';
import type { ListGroup } from '~/composables/useNewDeck';
import { type CountedSource, type SourceName, sourceKey } from '~/utils/study';

/** The lists of words, by what they are for: a press on a group leads to the lists that it has. */
const props = defineProps<{
  group: ListGroup | null;
  has: (source: SourceName) => boolean;
  isHere: (source: SourceName) => boolean;
  fromZero: boolean;
}>();
const emit = defineEmits<{ open: [group: ListGroup]; toggle: [source: SourceName] }>();

const { t } = useI18n();
const { formatNumber, formatPercent } = useFormat();
const { listName } = useStudySourceName();

const GROUPS = [
  { id: 'common', icon: mdiTrendingUp, tone: 'yellow', lists: [STARTER_LIST, ...COMMON_LISTS] },
  { id: 'jlpt', icon: mdiSchool, tone: 'green', lists: JLPT_LISTS },
  { id: 'themes', icon: mdiShape, tone: 'blue', lists: THEME_LISTS },
] as const;
/** What some of them are says more with their words. */
const EXAMPLES: Record<string, string> = { onomatopoeia: 'ドキドキ, キラキラ, のんびり', counters: '枚, 本, 階, 冊' };
/** So few are left that a number would say that there are none. */
const ALMOST_ALL = 0.99;

const all = GROUPS.flatMap(({ lists }) => [...lists]);
/** How many words each one has, and how many of them the reader knows. */
const { counted } = useSourceCount(() => all.map((list) => ({ kind: 'word_set' as const, list })));
const countOf = (list: string) => counted.value?.of.get(sourceKey({ list }));

function known({ total, left, known: count }: CountedSource): string {
  if (props.fromZero || count === 0) return '';
  if (left === 0) return t('study.new.knowAll');
  return count / total >= ALMOST_ALL
    ? t('study.new.knowAlmostAll')
    : t('study.new.know', { share: formatPercent(Math.round((100 * count) / total) / 100) });
}
function aboutOf(list: string, isHere: boolean): string {
  if (isHere) return t('study.new.here');
  const count = countOf(list);
  if (EXAMPLES[list] || !count) return EXAMPLES[list] ?? '';
  // The name of the common ones says how many they are.
  const words = props.group === 'common' ? '' : t('study.words', { count: formatNumber(count.total) }, count.total);
  return [words, known(count)].filter(Boolean).join(' · ');
}
const lists = computed(() =>
  (GROUPS.find(({ id }) => id === props.group)?.lists ?? []).map((list) => {
    const source = { list };
    const isHere = props.isHere(source);
    return {
      list,
      source,
      name: props.group === 'jlpt' ? t(`study.new.levels.${list.slice(5)}`) : listName(list),
      about: aboutOf(list, isHere),
      lang: !isHere && EXAMPLES[list] ? 'ja' : undefined,
      isOut: isHere || countOf(list)?.left === 0,
    };
  }),
);
</script>

<template>
  <ul class="lists">
    <template v-if="group">
      <li v-for="{ list, source, name, about, lang, isOut } in lists" :key="list">
        <StudyNewPick :name="name" :about="about" :about-lang="lang" :chosen="has(source)" :disabled="isOut && !has(source)" :data-testid="`study-list-${list}`" @click="emit('toggle', source)" />
      </li>
    </template>
    <template v-else>
      <li v-for="{ id, icon, tone, lists: inside } in GROUPS" :key="id">
        <StudyNewWay :name="t(`study.new.groups.${id}`)" :about="t(`study.new.groups.${id}About`)" :icon="icon" :tone="tone" :chosen="inside.filter((list) => has({ list })).length" :data-testid="`study-lists-${id}`" @click="emit('open', id)" />
      </li>
    </template>
  </ul>
</template>

<style scoped>
.lists {
  display: grid;
  gap: 12px;
}

@media (max-width: 640px) {
  .lists {
    gap: 10px;
  }
}
</style>
