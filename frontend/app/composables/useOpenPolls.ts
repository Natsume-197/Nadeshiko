import type { Poll } from '@brigadasos/nadeshiko-sdk';

/**
 * The open polls, fetched once per visit in the browser for the home card. A vote anywhere goes through
 * `replacePoll`, so a poll answered on its page does not come back on the home.
 */
export function useOpenPolls() {
  const polls = useState<Poll[] | null>('nd-open-polls', () => null);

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

  return { polls, loadOpenPolls, replacePoll };
}
