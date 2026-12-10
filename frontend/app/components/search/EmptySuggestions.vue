<script setup lang="ts">
import type { MediaSummary } from '@brigadasos/nadeshiko-sdk';
import { isWordQuery, toHiragana } from '#shared/utils/wordEntry';
import { buildMediaPath, buildScopedSearchPath, buildWordSearchPath } from '~/utils/routes';
import { resolveWordsResponse } from '~/utils/resolvers';
import { reportError } from '~/utils/reportError';

/**
 * What an empty search can still lead to (task 65): other spellings of the word that do have sentences (冴える for
 * 冴る, さえる, …), and an anime written in the search box (`frieren`, `痛い one piece`). Asked for on the client
 * only, after the empty page is on screen; nothing shows unless a suggestion has results.
 */
const props = defineProps<{
  query: string;
  /** Other spellings from the word's dictionary entry. */
  alternates: string[];
}>();

const sdk = useNadeshikoSdk();
const posthog = usePostHog();
const localePath = useLocalePath();
const { mediaName } = useMediaName();

const MAX_WORDS = 3;
/** A Latin run shorter than this is too loose to be taken for a title. */
const MIN_TITLE_LETTERS = 4;

/** Ranked by sentence count, which is not shown: it ignores the reader's hidden titles and content rating. */
interface WordSuggestion {
  word: string;
  count: number;
}

interface TitleSuggestion {
  media: MediaSummary;
  /** The Japanese written next to the title (`痛い` in `痛い one piece`), to search inside it. */
  word: string | null;
}

const words = ref<WordSuggestion[]>([]);
const title = ref<TitleSuggestion | null>(null);

function toKatakana(text: string): string {
  return text.replace(/[ぁ-ゖ]/g, (char) => String.fromCharCode(char.charCodeAt(0) + 0x60));
}

/** Spellings worth checking: the entry's, then the query in the other kana script. */
function candidateWords(query: string, alternates: readonly string[]): string[] {
  const seen = new Set([query]);
  const out: string[] = [];
  // Only an all-kana query has another script to try: 冴る must not become 冴ル.
  const otherScript = /^[ぁ-ゖァ-ヶー]+$/.test(query) ? [toHiragana(query), toKatakana(query)] : [];
  for (const raw of [...alternates, ...otherScript]) {
    const word = raw.trim();
    if (!word || seen.has(word)) continue;
    seen.add(word);
    out.push(word);
  }
  return out.slice(0, 8);
}

const foldName = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** The Latin part of the query, and what is left once it is taken out. */
function splitLatin(query: string): { latin: string; rest: string } {
  const runs = query.match(/[A-Za-z][A-Za-z0-9'’:.!?\- ]*/g) ?? [];
  const latin = runs.join(' ').replace(/\s+/g, ' ').trim();
  const rest = runs.reduce((text, run) => text.replace(run, ' '), query).replace(/\s+/g, ' ').trim();
  return { latin, rest };
}

async function findWords(query: string): Promise<WordSuggestion[]> {
  const candidates = candidateWords(query, props.alternates);
  if (candidates.length === 0) return [];
  const data = await sdk.searchWords({ query: { words: candidates } });
  if (!data) return [];
  return resolveWordsResponse(data)
    .results.filter((row) => row.matchCount > 0)
    .sort((a, b) => b.matchCount - a.matchCount)
    .slice(0, MAX_WORDS)
    .map((row) => ({ word: row.word, count: row.matchCount }));
}

async function findTitle(query: string): Promise<TitleSuggestion | null> {
  const { latin, rest } = splitLatin(query);
  const folded = foldName(latin);
  if (folded.replace(/\d/g, '').length < MIN_TITLE_LETTERS) return null;
  const { media } = await sdk.searchMedia({ query: latin, take: 3 });
  const match = media.find((item) =>
    [item.nameRomaji, item.nameEn, item.nameJa].some((name) => name && foldName(name).includes(folded)),
  );
  if (!match) return null;
  return { media: match, word: rest && isWordQuery(rest) ? rest : null };
}

let requestId = 0;

async function load() {
  const id = ++requestId;
  words.value = [];
  title.value = null;
  const query = props.query.trim();
  if (!query) return;
  const hasLatin = /[A-Za-z]/.test(query);
  const [wordResult, titleResult] = await Promise.allSettled([
    hasLatin ? Promise.resolve([]) : findWords(query),
    hasLatin ? findTitle(query) : Promise.resolve(null),
  ]);
  if (id !== requestId) return;
  if (wordResult.status === 'fulfilled') words.value = wordResult.value;
  else reportError('search:empty-suggestions-words-failed', wordResult.reason, { query });
  if (titleResult.status === 'fulfilled') title.value = titleResult.value;
  else reportError('search:empty-suggestions-title-failed', titleResult.reason, { query });
}

onMounted(load);
watch(() => [props.query, props.alternates.join('|')], load);

const titlePath = computed(() => {
  const suggestion = title.value;
  if (!suggestion) return null;
  return localePath(
    suggestion.word
      ? buildScopedSearchPath(suggestion.word, suggestion.media.publicId)
      : buildMediaPath(suggestion.media.slug),
  );
});

const track = (kind: 'word' | 'title' | 'word_in_title', suggestion: string) => {
  posthog?.capture('search_empty_suggestion_clicked', { query: props.query, kind, suggestion });
};
</script>

<template>
  <div
    v-if="title || words.length > 0"
    data-testid="search-empty-suggestions"
    class="mt-4 flex flex-wrap items-center justify-center gap-2 yomitan-ignore">
    <NuxtLink
      v-if="title && titlePath"
      :to="titlePath"
      class="nd-btn"
      data-testid="search-empty-suggestion-title"
      @click="track(title.word ? 'word_in_title' : 'title', title.media.publicId)">
      {{
        title.word
          ? $t('searchContainer.emptyFallback.wordInTitle', { word: title.word, title: mediaName(title.media) })
          : $t('searchContainer.emptyFallback.seeTitle', { title: mediaName(title.media) })
      }}
    </NuxtLink>
    <template v-if="words.length > 0">
      <span class="text-sm text-ink-muted">{{ $t('searchContainer.emptyFallback.try') }}</span>
      <NuxtLink
        v-for="suggestion in words"
        :key="suggestion.word"
        :to="localePath(buildWordSearchPath(suggestion.word))"
        class="nd-btn"
        lang="ja"
        data-testid="search-empty-suggestion-word"
        @click="track('word', suggestion.word)">
        {{ suggestion.word }}
      </NuxtLink>
    </template>
  </div>
</template>
