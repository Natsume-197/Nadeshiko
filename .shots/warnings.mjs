import { createRequire } from 'node:module';
const { chromium } = createRequire(new URL('../frontend/package.json', import.meta.url))('@playwright/test');
const browser = await chromium.launch({ channel: 'chrome' });
for (const session of [null, 'free']) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'es-ES' });
  if (session) await context.addCookies([{ name: 'nadeshiko.session_token', value: session, domain: 'localhost', path: '/' }]);
  const page = await context.newPage();
  page.on('console', (m) => m.type() === 'error' && console.log('MAIN', session, m.text().slice(0, 120)));
  await page.goto('http://localhost:4174/es/search?query=%E6%99%82', { waitUntil: 'load' });
  await page.waitForTimeout(3000);
  console.log('loaded', await page.locator('[data-testid=share-button]').count(), 'cards; grammar buttons', await page.locator('[data-testid=toggle-grammar]').count());
}
await browser.close();
