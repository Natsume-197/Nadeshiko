<script setup lang="ts">
import { BASIC_GRAMMAR } from '@brigadasos/nadeshiko-shared/grammarPanel';
import { mdiLockOutline, mdiMagnify } from '@mdi/js';
import { useGrammarAccess, grammarComboKey } from '~/composables/useGrammarAccess';
import { useSearchFilterUsage } from '~/composables/useSearchFilterUsage';
import { searchScopeQuery } from '~/utils/routes';
import { loadSentenceGrammar, type SentenceGrammarPoint } from '~/utils/sentenceGrammar';

/**
 * The grammar one sentence uses, opened from its card: each point leads to more sentences with it. Seeing them is free
 * for every reader; searching one goes through the same gate as the search bar's grammar filter.
 *
 * Enter stays inside: on the page it plays the focused card instead of following the focused link.
 */
const props = defineProps<{ publicId: string; mediaPublicId: string }>();
/** The stretches of the sentence to mark: the pointed-at point's, else every listed one's but the basics. */
const emit = defineEmits<{ mark: [spans: { b: number; e: number }[]] }>();

const { t } = useI18n();
const route = useRoute();
const localePath = useLocalePath();
const { openLoginModal } = useLoginModal();
const access = useGrammarAccess();
const filterUsage = useSearchFilterUsage();
const user = userStore();
const posthog = usePostHog();
const { scrollBehavior } = useMotionPreference();

const panel = ref<HTMLElement | null>(null);
const points = ref<SentenceGrammarPoint[] | null>(null);
const failed = ref(false);
const showBasics = ref(false);
const pointedAt = ref<string | null>(null);

const notable = computed(() => (points.value ?? []).filter((point) => !BASIC_GRAMMAR.has(point.slug)));
const basicCount = computed(() => (points.value?.length ?? 0) - notable.value.length);
/** With nothing but basics there is nothing for them to bury. */
const canHideBasics = computed(() => notable.value.length > 0 && basicCount.value > 0);
const listed = computed(() => (canHideBasics.value && !showBasics.value ? notable.value : (points.value ?? [])));

watchEffect(() => {
  const pointed = points.value?.find((point) => point.slug === pointedAt.value);
  emit('mark', (pointed ? [pointed] : notable.value).flatMap((point) => point.spans));
});

async function load() {
  failed.value = false;
  try {
    points.value = await loadSentenceGrammar(props.publicId);
    posthog?.capture('sentence_grammar_opened', {
      segment_id: props.publicId,
      media_id: props.mediaPublicId,
      point_count: points.value.length,
      basic_count: basicCount.value,
    });
    // On a phone the card's buttons are often at the bottom of the screen, and the list would open below it.
    await nextTick();
    panel.value?.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' });
  } catch {
    failed.value = true;
  }
}

onMounted(() => {
  void load();
  void access.refresh();
});

const gateOf = (point: SentenceGrammarPoint) => access.gateFor(grammarComboKey([point.slug], []));

/** Today's free searches are gone: said before the tap, not by the Plus page it leads to. */
const isLocked = (point: SentenceGrammarPoint) => gateOf(point) === 'locked-patreon';
const hint = computed(() => {
  if (!user.isLoggedIn) return t('sentenceGrammar.hintSignIn');
  return listed.value.some(isLocked) ? t('searchFilters.grammarComboLockedPatreon') : t('sentenceGrammar.hint');
});

// The scope the reader is in follows, as it does when a word of the sentence is searched.
const target = (point: SentenceGrammarPoint) => ({
  path: localePath('/search'),
  query: { ...searchScopeQuery(route.query), grammar: point.name },
});

async function pick(event: MouseEvent, point: SentenceGrammarPoint) {
  // A new tab is the browser's business, and the results page there explains the gate.
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  let gate = gateOf(point);
  if (gate === 'locked-patreon') {
    await access.refresh();
    gate = gateOf(point);
  }
  const outcome = gate === 'locked-sign-in' ? 'sign_in' : gate === 'locked-patreon' ? 'plus' : 'searched';
  posthog?.capture('sentence_grammar_picked', {
    grammar_point: point.slug,
    level: point.level,
    basic: BASIC_GRAMMAR.has(point.slug),
    outcome,
  });
  if (outcome === 'sign_in') return openLoginModal('grammar_combo');
  if (outcome === 'plus') return navigateTo(localePath('/plus'));
  filterUsage.record({ keys: ['grammar'], sources: { grammar: 'sentence' } });
  return navigateTo(target(point));
}

const levelLabel = (point: SentenceGrammarPoint) =>
  point.level === 'NON_JLPT' ? t('searchFilters.grammarLevelNonJlpt') : point.level;
</script>

<template>
  <section
    ref="panel"
    data-testid="segment-grammar"
    :aria-label="t('sentenceGrammar.title')"
    class="mb-3 scroll-mb-24 scroll-mt-20 rounded-lg border border-hairline bg-card-background py-1.5 text-sm"
    @keydown.enter.stop
  >
    <p v-if="failed" role="status" class="px-3 py-1.5 text-ink-muted">
      {{ t('sentenceGrammar.unavailable') }}
      <button type="button" class="ms-2 font-medium text-ink hover:underline" @click="load">
        {{ t('episodePrep.retry') }}
      </button>
    </p>
    <p v-else-if="!points" role="status" class="px-3 py-1.5 text-ink-muted">{{ t('searchRecents.loading') }}</p>
    <p v-else-if="!points.length" role="status" class="px-3 py-1.5 text-ink-muted">{{ t('sentenceGrammar.none') }}</p>
    <template v-else>
      <div class="flex flex-wrap items-baseline justify-between gap-x-3 px-3 pb-1 pt-0.5 text-xs text-ink-muted">
        <p>{{ hint }}</p>
        <p v-if="access.quota.value" data-testid="segment-grammar-quota" class="tabular-nums">
          {{ t('searchFilters.grammarRemaining', access.quota.value) }}
        </p>
      </div>
      <ul class="m-0 list-none p-0">
        <li v-for="point in listed" :key="point.slug">
          <NuxtLink v-slot="{ href }" :to="target(point)" custom>
            <a
              :href="href ?? undefined"
              :data-grammar="point.slug"
              :title="point.meaning"
              class="segment-grammar-point grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-2.5 px-3 py-2 transition-colors hover:bg-control-hover sm:flex sm:py-1.5"
              @click="pick($event, point)"
              @mouseenter="pointedAt = point.slug"
              @mouseleave="pointedAt = null"
              @focus="pointedAt = point.slug"
              @blur="pointedAt = null"
            >
              <span lang="ja" class="text-base font-semibold text-ink">{{ point.pattern }}</span>
              <span lang="en" class="col-span-2 row-start-2 min-w-0 text-ink-muted sm:flex-1 sm:truncate">
                {{ point.meaning }}
              </span>
              <span class="flex items-center gap-x-2.5">
                <span
                  class="nd-level text-xs font-semibold text-[color-mix(in_srgb,var(--level)_75%,var(--ink))]"
                  :data-level="point.level.toLowerCase()"
                >
                  {{ levelLabel(point) }}
                </span>
                <UiBaseIcon
                  :path="isLocked(point) ? mdiLockOutline : mdiMagnify"
                  size="16"
                  w="w-4"
                  h="h-4"
                  class="text-ink-faint"
                />
              </span>
            </a>
          </NuxtLink>
        </li>
      </ul>
      <button
        v-if="canHideBasics"
        type="button"
        data-testid="segment-grammar-basics"
        :aria-expanded="showBasics"
        class="px-3 py-2 text-xs font-medium text-ink-muted hover:text-ink hover:underline sm:py-1.5"
        @click="showBasics = !showBasics"
      >
        {{ showBasics ? t('mediaGrammar.less') : t('sentenceGrammar.basics', { n: basicCount }) }}
      </button>
    </template>
  </section>
</template>

<style scoped>
.segment-grammar-point:focus-visible {
  outline: 2px solid var(--input-focus-ring);
  outline-offset: -2px;
}
</style>
