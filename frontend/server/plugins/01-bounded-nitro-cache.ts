import {
  createBoundedMemoryDriver,
  DEFAULT_NITRO_CACHE_MAX_BYTES,
  DEFAULT_NITRO_CACHE_MAX_ENTRIES,
} from '~~/server/utils/boundedMemoryDriver';

/**
 * Nitro mounts `/cache` onto unstorage's unbounded `memory` Map in production builds, so every
 * `defineCachedEventHandler` (kanji cards, word lookups, media slugs, grammar) accumulates entries until
 * restart. Replace that mount once at boot with a bounded LRU driver (64 MiB / 2,000 entries per worker).
 */
export default defineNitroPlugin(async () => {
  if (import.meta.dev) return;

  const storage = useStorage();
  await storage.unmount('cache');
  storage.mount(
    'cache',
    createBoundedMemoryDriver({
      maxEntries: DEFAULT_NITRO_CACHE_MAX_ENTRIES,
      maxBytes: DEFAULT_NITRO_CACHE_MAX_BYTES,
    }),
  );
});
