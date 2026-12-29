<script setup lang="ts">
import { mdiCheckBold } from '@mdi/js';
import { type AnkiAbout, readLinkCode, showLinkCode } from '@brigadasos/nadeshiko-shared/ankiAddon';
import { useLocalStorage } from '@vueuse/core';
import { ankiCodeApi } from '~/composables/useAnkiAddon';
import { apiErrorStatus, handleApiError } from '~/utils/apiError';
import { posthog } from '~/utils/posthogClient';

/** Where Anki sends its reader to say that it is theirs. Nothing is connected until they press the button. */
definePageMeta({
  robots: false,
  middleware: [
    (to) => {
      // Without a code there is nothing to connect here, but how to do it is where the decks are chosen.
      const page = useRuntimeConfig().public.cardOrigin ? '/study#anki' : '/tools/anki';
      if (!to.query.code) return navigateTo(useLocalePath()(page), { replace: true });
    },
    'locale-preference',
  ],
});

const { t } = useI18n();
const { formatRelativeTime } = useFormat();
const route = useRoute();
const localePath = useLocalePath();
const account = userStore();
const { openLoginModal } = useLoginModal();
/** Without a place for the files of the cards, no deck can be reviewed here. */
const { cardOrigin } = useRuntimeConfig().public;

const code = computed(() => readLinkCode(route.query.code));
type State = 'looking' | 'asked' | 'done' | 'refused' | 'gone' | 'tooMany' | 'impersonating' | 'failed';
const state = ref<State>('looking');
const about = ref<{ about: AnkiAbout; createdAt: number } | null>(null);
const isAnswering = ref(false);
/** They are connecting it from the welcome, to bring their words, and choose there the decks they are in. */
const A_DAY_MS = 86_400_000;
const welcomeAt = useLocalStorage('nd-anki-welcome', 0, { writeDefaults: false });
const isForWelcome = ref(false);

const PROBLEMS: Record<number, State> = { 403: 'impersonating', 404: 'gone', 429: 'tooMany' };
function fail(error: unknown): void {
  state.value = PROBLEMS[apiErrorStatus(error) ?? 0] ?? 'failed';
  if (state.value === 'failed') handleApiError('anki-addon:link-failed', error, { toastKey: false });
}

async function look(): Promise<void> {
  if (!account.isLoggedIn) return;
  if (!code.value) {
    state.value = 'gone';
    return;
  }
  state.value = 'looking';
  try {
    about.value = await ankiCodeApi.look(code.value);
    state.value = 'asked';
  } catch (error) {
    fail(error);
  }
}

async function answer(approve: boolean): Promise<void> {
  if (!code.value) return;
  const reader = account.userId;
  isAnswering.value = true;
  try {
    await ankiCodeApi.answer(code.value, approve, Number(reader));
    isForWelcome.value = Date.now() - welcomeAt.value < A_DAY_MS;
    state.value = approve ? 'done' : 'refused';
    posthog.capture('anki_addon_link_answered', { approved: approve });
    // The code is spent. Whoever loads the page again, to see how their deck is coming, sees it among their decks.
    if (approve) window.history.replaceState(window.history.state, '', localePath(cardOrigin ? '/study' : '/tools/anki'));
    // The button they pressed is gone: the keyboard goes on from what came of it.
    await nextTick();
    title.value?.focus();
  } catch (error) {
    // Somebody else may have signed in meanwhile, in another tab. Then the page asks them.
    if (apiErrorStatus(error) === 403) await account.getBasicInfo();
    if (account.userId === reader) fail(error);
  } finally {
    isAnswering.value = false;
  }
}

onMounted(look);
watch([() => account.userId, code], look);

const title = useTemplateRef<HTMLElement>('title');
const heading = computed(() => {
  if (!account.isLoggedIn || state.value === 'asked' || state.value === 'looking') return t('ankiAddon.link.title');
  if (state.value === 'done' || state.value === 'refused' || state.value === 'gone') return t(`ankiAddon.link.${state.value}`);
  return t('ankiAddon.link.refused');
});
const explanation = computed(() => {
  if (!account.isLoggedIn) return t('ankiAddon.link.signIn');
  if (state.value === 'done' && (cardOrigin || isForWelcome.value)) return '';
  if (state.value === 'done' || state.value === 'refused' || state.value === 'gone') return t(`ankiAddon.link.${state.value}About`);
  if (state.value === 'tooMany' || state.value === 'impersonating') return t(`ankiAddon.link.${state.value}`);
  return state.value === 'failed' ? t('errors.generic') : '';
});
useSeoMeta({ title: heading });
</script>

<template>
  <div class="anki-link" data-testid="anki-link">
    <div v-if="account.isLoggedIn && state === 'done'" class="anki-link__done"><UiBaseIcon :path="mdiCheckBold" size="30" /></div>
    <h1 ref="title" tabindex="-1">{{ heading }}</h1>
    <p v-if="explanation" class="anki-link__quiet" role="status" data-testid="anki-link-state">{{ explanation }}</p>

    <button v-if="!account.isLoggedIn" type="button" class="nd-btn-accent" data-testid="anki-link-sign-in" @click="openLoginModal('anki_addon')">
      {{ t('study.review.signIn') }}
    </button>
    <span v-else-if="state === 'looking'" class="nd-spinner" />
    <template v-else-if="state === 'asked' && about && code">
      <p>{{ t('ankiAddon.link.compare') }}</p>
      <p class="anki-link__code" data-testid="anki-link-code">{{ showLinkCode(code) }}</p>
      <div class="anki-link__card">
        <p>
          <strong>{{ t('ankiAddon.linked', { system: about.about.system }) }}</strong>
          <span class="anki-link__quiet">{{ t('ankiAddon.link.asked', { when: formatRelativeTime(about.createdAt, { inSentence: true }) }) }}</span>
        </p>
        <p>{{ t('ankiAddon.link.can') }}</p>
        <ul>
          <li v-for="what in ['canRead', 'canAnswers', 'canNotes', 'canScenes']" :key="what">{{ t(`ankiAddon.link.${what}`) }}</li>
        </ul>
        <p class="anki-link__quiet">{{ t('ankiAddon.link.cant') }}</p>
      </div>
      <div class="anki-link__actions">
        <button type="button" class="nd-btn-accent" :disabled="isAnswering" data-testid="anki-link-connect" @click="answer(true)">{{ t('ankiAddon.link.connect') }}</button>
        <button type="button" class="nd-btn" :disabled="isAnswering" data-testid="anki-link-refuse" @click="answer(false)">{{ t('ankiAddon.link.refuse') }}</button>
      </div>
      <p class="anki-link__quiet">{{ t('ankiAddon.link.as', { name: account.userName }) }}</p>
    </template>
    <NuxtLink v-else-if="state === 'done' && isForWelcome" :to="localePath('/welcome#anki')" class="nd-btn-accent" data-testid="anki-link-welcome">
      {{ t('ankiAddon.link.toWords') }}
    </NuxtLink>
    <StudyAnkiStart v-else-if="state === 'done' && cardOrigin" />
    <div v-else-if="state === 'done'" class="anki-link__actions">
      <NuxtLink :to="localePath('/tools/anki')" class="nd-btn-accent">{{ t('ankiAddon.link.toNotes') }}</NuxtLink>
      <NuxtLink :to="localePath('/tools/vocabulary?tab=sources')" class="nd-btn" data-testid="anki-link-words">{{ t('ankiAddon.link.toWords') }}</NuxtLink>
    </div>
    <button v-else-if="state === 'failed'" type="button" class="nd-btn" @click="look">{{ t('searchContainer.retryButton') }}</button>
  </div>
</template>

<style scoped>
.anki-link {
  display: flex;
  max-width: 520px;
  min-height: 60vh;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  margin-inline: auto;
  padding: 48px 16px 72px;
  color: var(--ink);
  text-align: center;
}

.anki-link h1 {
  font-size: 26px;
  font-weight: 700;
  line-height: 1.3;
  outline: none;
  text-wrap: balance;
}

.anki-link__quiet {
  font-size: 14px;
  line-height: 1.55;
  color: var(--ink-muted);
}

.anki-link__done {
  display: grid;
  width: 64px;
  height: 64px;
  place-items: center;
  border-radius: 50%;
  background: rgb(16 185 129 / 0.15);
  color: rgb(16 185 129);
}

.anki-link__code {
  padding: 10px 22px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--card-background);
  font-family: ui-monospace, monospace;
  font-size: 32px;
  font-weight: 700;
  letter-spacing: 0.06em;
}

.anki-link__card {
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 10px;
  padding: 16px 18px;
  border: 1px solid var(--line-subtle);
  border-radius: 12px;
  background: var(--card-background);
  font-size: 15px;
  line-height: 1.5;
  text-align: start;
}

.anki-link__card p > * {
  display: block;
}

.anki-link__card ul {
  padding-inline-start: 20px;
  list-style: disc;
}

.anki-link__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
}

.anki-link button,
.anki-link a {
  min-height: 44px;
  padding-inline: 22px;
}

.anki-link .nd-btn {
  color: var(--ink);
}
</style>
