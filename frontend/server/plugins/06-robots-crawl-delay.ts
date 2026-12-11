import { applyCrawlDelay } from '~~/server/utils/robotsCrawlDelay';

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('robots:robots-txt', (ctx) => {
    ctx.robotsTxt = applyCrawlDelay(ctx.robotsTxt);
  });
});
