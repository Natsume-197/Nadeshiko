import type { Poll } from '@brigadasos/nadeshiko-sdk';

/**
 * The open polls, fetched once per visit in the browser and shared by the header dot and the home card. A vote
 * anywhere goes through `replacePoll`, so the dot goes out as soon as the last open poll is answered.
 */
export function useOpenPolls() {
  const polls = useState<Poll[] | null>('nd-open-polls', () => null);
  const user = userStore();

  async function loadOpenPolls(force = false): Promise<Poll[]> {
    if (polls.value && !force) return polls.value;
    try {
      const { items } = await $fetch<{ items: Poll[] }>('/v1/polls', { query: { status: 'OPEN', take: 20 } });
      polls.value = items;
    } catch {
      // A failed load must not disturb the page: no dot, no card.
      polls.value = [];
    }
    return polls.value;
  }

  function replacePoll(updated: Poll) {
    if (!polls.value) return;
    polls.value = polls.value.map((poll) => (poll.id === updated.id ? updated : poll));
  }

  /** An open poll this reader could still answer (signed out: any poll open to everyone). */
  const hasPendingPoll = computed(() =>
    (polls.value ?? []).some(
      (poll) => poll.isOpen && poll.myVote === null && (user.isLoggedIn ? poll.canVote : poll.audience === 'ALL'),
    ),
  );

  return { polls, loadOpenPolls, replacePoll, hasPendingPoll };
}
