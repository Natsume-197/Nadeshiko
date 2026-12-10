import type { Category } from '@brigadasos/nadeshiko-sdk';
import { useServerSdk } from '~~/server/utils/sdk';

const TAKE = 10;
const CATEGORIES: readonly Category[] = ['ANIME', 'JDRAMA', 'YOUTUBE', 'AUDIOBOOK'];

// Shared/SWR-cached data deliberately ignores hidden-media preferences. Propagate failures so the page
// can show its retry state rather than silently render an empty grid.
// Fetch the overall feed and each category's latest slice together so switching tabs on the home page
// is instant with a single cached response.
const handler = defineEventHandler(async (event) => {
  const sdk = useServerSdk(event);
  const [all, ...perCategory] = await Promise.all([
    sdk.listMedia({ take: TAKE }),
    ...CATEGORIES.map((category) => sdk.listMedia({ take: TAKE, category })),
  ]);

  const byCategory = Object.fromEntries(
    CATEGORIES.map((category, index) => [category, perCategory[index]?.media ?? []]),
  ) as Record<Category, typeof all.media>;

  return {
    ...all,
    byCategory,
  };
});

// Five minutes suits import-driven updates. One key: the response depends on nothing in the request.
export default defineCachedEventHandler(handler, {
  name: 'home-recent-media',
  swr: true,
  maxAge: 300,
  getKey: () => 'latest',
});
