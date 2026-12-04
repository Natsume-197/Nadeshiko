<script setup lang="ts">
import { mdiChevronRight } from '@mdi/js';
import { GRAMMAR_LEVELS, type GrammarIndex, type GrammarLevel } from '~/utils/grammar';
import { glossLanguageFor } from '~/utils/wordCard';

/**
 * The learn hub (task 57): one row per JLPT level with what we have for it, grammar lessons, vocabulary and kanji,
 * and a link to each. A level only links to what exists, so the page grows as grammar reaches N4 and beyond.
 */
interface KanjiIndexAnswer {
  groups: Array<{ id: string; count: number }>;
}

interface VocabularyAnswer {
  levels: Array<{ level: string; count: number }>;
}

const { t, locale } = useI18n();
const localePath = useLocalePath();
const { formatNumber } = useFormat();

const glossLocale = computed(() => glossLanguageFor(locale.value));

const [{ data: grammar }, { data: kanji }, { data: vocabulary }] = await Promise.all([
  useAsyncData('learn-grammar', () => $fetch<GrammarIndex>('/api/grammar'), { server: true, lazy: false }),
  useAsyncData(
    () => `learn-kanji-${glossLocale.value}`,
    () =>
      $fetch<KanjiIndexAnswer>('/api/dictionary/kanji-index', {
        query: { locale: glossLocale.value, by: 'jlpt', level: 'n5' },
      }),
    { server: true, lazy: false },
  ),
  useAsyncData(
    () => `learn-vocabulary-${glossLocale.value}`,
    () => $fetch<VocabularyAnswer>('/api/dictionary/vocabulary', { query: { locale: glossLocale.value } }),
    { server: true, lazy: false },
  ),
]);

interface LearnLink {
  key: 'grammar' | 'vocabulary' | 'kanji';
  count: string;
  to: { path: string; query?: Record<string, string> };
}

const levels = computed(() =>
  GRAMMAR_LEVELS.map((level: GrammarLevel) => {
    const id = level.toLowerCase();
    const lessons = grammar.value?.levels.find((item) => item.level === level)?.points ?? 0;
    const kanjiCount = kanji.value?.groups.find((group) => group.id === id)?.count ?? 0;
    const words = vocabulary.value?.levels.find((item) => item.level === id)?.count ?? 0;
    const links: LearnLink[] = [];
    if (lessons > 0) {
      links.push({
        key: 'grammar',
        count: t('grammar.lessons', { count: formatNumber(lessons) }),
        to: { path: localePath('/grammar'), query: level === 'N5' ? undefined : { level: id } },
      });
    }
    if (words > 0) {
      links.push({
        key: 'vocabulary',
        count: t('learn.wordCount', { count: formatNumber(words) }),
        to: { path: localePath('/vocabulary'), query: level === 'N5' ? undefined : { level: id } },
      });
    }
    if (kanjiCount > 0) {
      links.push({
        key: 'kanji',
        count: t('learn.kanjiCount', { count: formatNumber(kanjiCount) }),
        to: { path: localePath('/kanji'), query: { by: 'jlpt', level: id } },
      });
    }
    return { level, id, links };
  }).filter((row) => row.links.length > 0),
);

const title = computed(() => t('seo.learn.title'));
const description = computed(() => t('seo.learn.description'));
useSeoMeta({
  title: () => title.value,
  description: () => description.value,
  ogTitle: () => title.value,
  ogDescription: () => description.value,
});
useSchemaOrg(
  computed(() => [
    defineWebPage(),
    defineBreadcrumb({
      itemListElement: [
        { name: t('navbar.buttons.home'), item: localePath('/') },
        { name: t('navbar.menu.learn'), item: localePath('/learn') },
      ],
    }),
  ]),
);
</script>

<template>
  <div class="nd-page-narrow learn">
    <header class="learn__head">
      <h1 class="learn__title">{{ t('navbar.menu.learn') }}</h1>
    </header>

    <ol class="learn__list">
      <li v-for="row in levels" :key="row.level" class="learn-level nd-level" :data-level="row.id">
        <span class="learn-level__badge">{{ row.level }}</span>
        <div class="learn-level__body">
          <h2 class="learn-level__name">JLPT {{ row.level }}</h2>
          <p class="learn-level__counts">{{ row.links.map((link) => link.count).join(' · ') }}</p>
        </div>
        <nav class="learn-level__links" :aria-label="`JLPT ${row.level}`">
          <NuxtLink
            v-for="link in row.links"
            :key="link.key"
            :to="link.to"
            class="learn-level__link"
            :data-testid="`learn-${row.id}-${link.key}`"
          >
            {{ t(`navbar.buttons.${link.key}`) }}
            <UiBaseIcon :path="mdiChevronRight" :size="16" />
          </NuxtLink>
        </nav>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.learn {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 28px 16px 72px;
}

.learn__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 24px 28px;
  border-radius: 12px;
  border: 1px solid var(--line);
  background:
    radial-gradient(circle at 0% 0%, color-mix(in srgb, var(--accent) 7%, transparent), transparent 45%),
    var(--surface);
  box-shadow: var(--shadow-card);
}

.learn__title {
  font-size: 30px;
  font-weight: 700;
  letter-spacing: -0.025em;
  color: var(--ink);
}

.learn__list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* Each level keeps its hue (`.nd-level`), mixed into the theme's surface so it reads in light and dark. */
.learn-level {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) auto;
  align-items: center;
  gap: 18px;
  padding: 18px 22px;
  border-radius: 12px;
  border: 1px solid var(--line);
  background: var(--surface);
  box-shadow: var(--shadow-card);
}

.learn-level__badge {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--level) 16%, transparent);
  color: var(--level);
  font-size: 18px;
  font-weight: 800;
  letter-spacing: -0.02em;
}

.learn-level__name {
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.015em;
  color: var(--ink);
}

.learn-level__counts {
  margin-top: 2px;
  font-size: 13px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.learn-level__links {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}

.learn-level__link {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 7px 10px 7px 14px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--background);
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
  transition:
    background-color 0.12s ease,
    border-color 0.12s ease,
    color 0.12s ease;
}

.learn-level__link:hover {
  border-color: color-mix(in srgb, var(--level) 45%, var(--line));
  background: color-mix(in srgb, var(--level) 10%, var(--background));
  color: var(--level);
}

@media (max-width: 640px) {
  .learn-level {
    grid-template-columns: 44px minmax(0, 1fr);
    gap: 12px 14px;
    padding: 16px;
  }

  .learn-level__badge {
    width: 44px;
    height: 44px;
    font-size: 16px;
  }

  .learn-level__links {
    grid-column: 1 / -1;
    justify-content: flex-start;
  }
}
</style>
