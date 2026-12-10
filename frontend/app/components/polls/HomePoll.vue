<script setup lang="ts">
import type { Poll } from '@brigadasos/nadeshiko-sdk';
import PollCard from '~/components/polls/PollCard.vue';
import { openNudgePanels } from '~/composables/useNudgePanel';
import { pendingHomePolls, readDismissedPolls, writeDismissedPolls } from '~/utils/polls';

/**
 * The home page's polls (task 60): the open polls the reader can still vote in, newest first, one at a time. Loaded in
 * the browser only, so a cached page never carries someone's vote. It floats in the bottom-left corner. Closing one
 * shows the next; after voting the results stay, with a button to the next one when there is one.
 */
const user = userStore();
const queue = ref<Poll[]>([]);
const index = ref(0);
const current = computed(() => queue.value[index.value] ?? null);
// The sign-up and language nudges share this corner; the poll waits until they are answered.
const visible = computed(() => current.value !== null && openNudgePanels.value === 0);

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const { loadOpenPolls, replacePoll } = useOpenPolls();

async function load() {
  const items = await loadOpenPolls();
  queue.value = pendingHomePolls(items, readDismissedPolls(storage()), user.isLoggedIn);
  index.value = 0;
}

function onVoted(poll: Poll) {
  queue.value = queue.value.map((item) => (item.id === poll.id ? poll : item));
  replacePoll(poll);
}

function next() {
  index.value += 1;
}

function dismiss() {
  const poll = current.value;
  if (!poll) return;
  // A voted poll never comes back on its own, so only unvoted ones need remembering.
  if (poll.myVote === null) {
    const ids = readDismissedPolls(storage());
    ids.add(poll.id);
    writeDismissedPolls(storage(), ids);
    usePostHog()?.capture('poll_dismissed', { poll_id: poll.id });
  }
  next();
}

onMounted(load);
// Signing in from the card changes what the reader may vote in.
// The header reloads the list when signing in changes what the reader may vote in; rebuild the queue from it.
watch(
  () => user.isLoggedIn,
  async () => {
    await loadOpenPolls(true);
    await load();
  },
);
</script>

<template>
  <!-- Bottom-left, clear of the feedback button in the other corner; on phones it stops short of that button. -->
  <Transition name="home-poll" mode="out-in">
    <div v-if="visible && current" :key="current.id" class="fixed bottom-4 left-4 right-20 z-40 sm:right-auto sm:w-[22rem]">
      <PollCard
        :poll="current"
        dismissible
        show-link
        surface="home"
        :position="queue.length > 1 ? { index: index + 1, total: queue.length } : undefined"
        :has-next="index < queue.length - 1"
        class="max-h-[70vh] overflow-y-auto shadow-2xl shadow-black/40"
        @voted="onVoted"
        @dismiss="dismiss"
        @next="next"
      />
    </div>
  </Transition>
</template>

<style scoped>
.home-poll-enter-active,
.home-poll-leave-active {
  transition:
    opacity 0.25s ease,
    transform 0.25s ease;
}
.home-poll-enter-from,
.home-poll-leave-to {
  opacity: 0;
  transform: translateY(1rem);
}
@media (prefers-reduced-motion: reduce) {
  .home-poll-enter-active,
  .home-poll-leave-active {
    transition: none;
  }
}
</style>
