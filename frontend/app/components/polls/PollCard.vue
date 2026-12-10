<script setup lang="ts">
import { mdiArrowRight, mdiCheck, mdiChartBoxOutline, mdiClose } from '@mdi/js';
import type { Poll } from '@brigadasos/nadeshiko-sdk';
import { handleApiError } from '~/utils/apiError';
import { pollClosingLabel, pollPercent } from '~/utils/polls';

/**
 * One poll (task 60). Options are buttons until the reader votes; then, or once the poll closes, they turn into bars
 * with percentages. A single-answer poll votes on the first click; a multiple-answer one collects ticks first.
 */
const props = withDefaults(
  defineProps<{
    poll: Poll;
    dismissible?: boolean;
    showLink?: boolean;
    /** "2/3" in the header when the card walks through several polls. */
    position?: { index: number; total: number };
    /** Offer a button to the next poll once this one shows its results. */
    hasNext?: boolean;
    /** Where the poll is shown, for analytics attribution. */
    surface?: 'home' | 'polls';
  }>(),
  { surface: 'polls' },
);
const emit = defineEmits<{ voted: [poll: Poll]; dismiss: []; next: [] }>();

const { t, locale } = useI18n();
const localePath = useLocalePath();
const user = userStore();
const { openLoginModal } = useLoginModal();

const picked = ref<string[]>([]);
const sending = ref(false);

const showResults = computed(() => props.poll.myVote !== null || !props.poll.isOpen);
const counted = computed(() => props.poll.options.some((option) => option.voteCount !== null));
const closing = computed(() => pollClosingLabel(props.poll, t, locale.value));

function choose(optionId: string) {
  if (!user.isLoggedIn) {
    openLoginModal('poll_vote');
    return;
  }
  if (!props.poll.canVote || sending.value) return;
  if (props.poll.multiple) {
    picked.value = picked.value.includes(optionId)
      ? picked.value.filter((id) => id !== optionId)
      : [...picked.value, optionId];
    return;
  }
  void submit([optionId]);
}

async function submit(optionIds: string[]) {
  if (optionIds.length === 0) return;
  sending.value = true;
  try {
    const updated = await $fetch<Poll>(`/v1/polls/${props.poll.id}/vote`, { method: 'POST', body: { optionIds } });
    picked.value = [];
    usePostHog()?.capture('poll_voted', {
      poll_id: props.poll.id,
      multiple: props.poll.multiple,
      option_count: optionIds.length,
      surface: props.surface,
    });
    emit('voted', updated);
  } catch (error) {
    handleApiError('polls.vote', error);
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <section class="rounded-xl border border-hairline bg-surface p-4 text-ink sm:p-5">
    <div class="mb-1.5 flex items-center justify-between gap-2 text-xs font-semibold text-brand">
      <NuxtLink v-if="showLink" :to="localePath('/polls')" class="inline-flex items-center gap-1.5 hover:text-brand-hover">
        <UiBaseIcon :path="mdiChartBoxOutline" w="w-4" h="h-4" size="16" />
        {{ t('polls.label') }}
      </NuxtLink>
      <span v-else class="inline-flex items-center gap-1.5">
        <UiBaseIcon :path="mdiChartBoxOutline" w="w-4" h="h-4" size="16" />
        {{ t('polls.label') }}
      </span>
      <span v-if="position" class="tabular-nums font-normal text-ink-faint">{{ position.index }}/{{ position.total }}</span>
      <button
        v-if="dismissible"
        type="button"
        class="-mr-1 ml-auto rounded p-1 text-ink-faint transition hover:bg-surface-hover hover:text-ink"
        :aria-label="t('polls.dismiss')"
        @click="emit('dismiss')"
      >
        <UiBaseIcon :path="mdiClose" w="w-4" h="h-4" size="16" />
      </button>
    </div>

    <p class="mb-3 text-base font-semibold leading-snug">{{ poll.question }}</p>

    <ul class="flex flex-col gap-2">
      <li v-for="option in poll.options" :key="option.id">
        <div
          v-if="showResults"
          class="relative overflow-hidden rounded-lg border border-hairline text-sm"
        >
          <div
            v-if="counted"
            class="absolute inset-y-0 left-0 bg-brand/15"
            :style="{ width: `${pollPercent(option.voteCount, poll.voterCount)}%` }"
          />
          <div class="relative flex items-center justify-between gap-3 px-3 py-2.5">
            <span class="flex min-w-0 items-center gap-1.5">
              <UiBaseIcon
                v-if="poll.myVote?.includes(option.id)"
                :path="mdiCheck"
                w="w-4"
                h="h-4"
                size="16"
                class="shrink-0 text-brand"
              />
              <span class="break-words">{{ option.label }}</span>
            </span>
            <span v-if="counted" class="shrink-0 tabular-nums text-ink-muted">
              {{ pollPercent(option.voteCount, poll.voterCount) }}%
            </span>
          </div>
        </div>
        <button
          v-else
          type="button"
          class="flex w-full items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-sm transition disabled:cursor-not-allowed disabled:opacity-60"
          :class="
            picked.includes(option.id)
              ? 'border-brand bg-brand/10 text-ink'
              : 'border-hairline hover:border-line-hover hover:bg-surface-hover'
          "
          :disabled="sending || (user.isLoggedIn && !poll.canVote)"
          :aria-pressed="poll.multiple ? picked.includes(option.id) : undefined"
          @click="choose(option.id)"
        >
          <span
            v-if="poll.multiple"
            class="flex size-4 shrink-0 items-center justify-center rounded border"
            :class="picked.includes(option.id) ? 'border-brand bg-brand text-white' : 'border-line-hover'"
          >
            <UiBaseIcon v-if="picked.includes(option.id)" :path="mdiCheck" w="w-3" h="h-3" size="12" />
          </span>
          <span class="break-words">{{ option.label }}</span>
        </button>
      </li>
    </ul>

    <button
      v-if="poll.multiple && !showResults && poll.canVote"
      type="button"
      class="mt-3 inline-flex h-9 items-center rounded-lg bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-hover disabled:opacity-50"
      :disabled="sending || picked.length === 0"
      @click="submit(picked)"
    >
      {{ t('polls.vote') }}
    </button>

    <div class="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-faint">
      <!-- The count waits for the reader's vote too, so it does not sway the answer. -->
      <span v-if="showResults">{{ t('polls.votes', { n: poll.voterCount }, poll.voterCount) }}</span>
      <span v-if="closing">{{ closing }}</span>
    </div>

    <button
      v-if="hasNext && showResults"
      type="button"
      class="mt-3 inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-hairline text-sm font-semibold transition hover:border-line-hover hover:bg-surface-hover"
      @click="emit('next')"
    >
      {{ t('polls.next') }}
      <UiBaseIcon :path="mdiArrowRight" w="w-4" h="h-4" size="16" />
    </button>
  </section>
</template>
