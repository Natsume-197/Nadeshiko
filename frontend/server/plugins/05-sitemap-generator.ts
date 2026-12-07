import memoryDriver from 'unstorage/drivers/memory';
import { env } from '~~/config/env';

export default defineNitroPlugin(async () => {
  // The isolated publisher gets fresh generation storage, independent of old
  // worker caches and their nested stale-while-revalidate values.
  if (env.NADESHIKO_SITEMAP_GENERATOR) {
    await useStorage().unmount('sitemap');
    useStorage().mount('sitemap', memoryDriver());
  }
});
