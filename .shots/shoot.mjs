import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(new URL('../frontend/package.json', import.meta.url))('@playwright/test');
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const BASE = 'http://localhost:4173';
const browser = await chromium.launch({ channel: 'chrome' });
const ONLY = process.env.ONLY_ROWS;
const DEVICES = ONLY ? {} : {
  celular: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  computador: { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1.5 },
};
const scene = (n) => `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${(n * 47) % 360} 45% 62%)"/><stop offset="1" stop-color="hsl(${(n * 47 + 60) % 360} 45% 32%)"/></linearGradient></defs><rect width="640" height="360" fill="url(#g)"/><circle cx="480" cy="110" r="46" fill="#fff" opacity=".35"/><path d="M0 300 L180 190 L300 270 L430 170 L640 290 V360 H0Z" fill="#000" opacity=".25"/></svg>`;
async function open(device, session, path = '/es/search?query=%E6%99%82') {
  const context = await browser.newContext({ ...DEVICES[device], locale: 'es-ES', colorScheme: 'light' });
  if (session) await context.addCookies([{ name: 'nadeshiko.session_token', value: session, domain: 'localhost', path: '/' }]);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', device, e.message));
  page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', device, m.text().slice(0, 200)));
  await page.route('https://cdn.nadeshiko.co/**', (r) => { const n = Number(/(\d)\.\w+$/.exec(r.request().url())?.[1] ?? 9); return r.fulfill({ contentType: 'image/svg+xml', body: scene(n) }); });
  await page.goto(BASE + path, { waitUntil: 'load' });
  await page.waitForTimeout(4000);
  return page;
}
const shot = async (page, name) => { await page.waitForTimeout(500); await page.screenshot({ path: `${OUT}${name}.png` }); console.log('shot', name, page.url()); };
const step = async (name, fn) => { try { await fn(); } catch (e) { console.log('FAILED', name, e.message.slice(0, 600)); } };
for (const device of Object.keys(DEVICES)) {
  await step(`${device} sin cuenta`, async () => {
    const page = await open(device, null);
    await shot(page, `${device}-1-boton`);
    await page.locator('[data-testid=toggle-grammar]').nth(0).click();
    await page.waitForTimeout(800);
    await shot(page, `${device}-2-panel-abierto`);
    await page.locator('[data-testid=segment-grammar-basics]').first().click();
    await shot(page, `${device}-3-basicos`);
    await page.locator('[data-grammar=kamoshirenai]').first().click();
    await page.waitForTimeout(1200);
    await shot(page, `${device}-6-sin-cuenta`);
  });
  await step(`${device} con cuenta`, async () => {
    const page = await open(device, 'free');
    const card = page.locator('[data-testid=toggle-grammar]').nth(2);
    await card.click();
    await page.waitForTimeout(800);
    const point = page.locator('[data-grammar=te-shimau]').first();
    await point.hover();
    await shot(page, `${device}-4-punto-elegido`);
    await point.click();
    await page.waitForURL(/grammar=/);
    await page.waitForTimeout(2500);
    await page.mouse.move(5, 5);
    await shot(page, `${device}-5-resultados`);
  });
  await step(`${device} sin busquedas`, async () => {
    const page = await open(device, 'spent');
    await page.locator('[data-testid=toggle-grammar]').nth(2).click();
    await page.waitForTimeout(1200);
    await shot(page, `${device}-7-sin-busquedas`);
    await page.locator('[data-grammar=te-shimau]').first().click();
    await page.waitForTimeout(3000);
    await shot(page, `${device}-8-sin-busquedas-al-elegir`);
  });
}
await step('filas', async () => {
  for (const width of [360, 390, 430, 768, 1024, 1249, 1280, 1366, 1440, 1536, 1920]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'es-ES' });
    const page = await context.newPage();
    await page.route('https://cdn.nadeshiko.co/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: scene(1) }));
    await page.goto(BASE + '/es/search?query=%E6%99%82', { waitUntil: 'load' });
    await page.waitForTimeout(2500);
    console.log('ROWS', width, JSON.stringify(await page.evaluate(() => {
      const b = document.querySelector('[data-testid=toggle-grammar]');
      const bar = b.parentElement;
      const kids = () => [...bar.children].filter((c) => c.offsetParent && c.getBoundingClientRect().width);
      const rows = () => new Set(kids().map((c) => Math.round((c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2) / 20))).size;
      const used = () => Math.round(kids().reduce((n, c) => n + c.getBoundingClientRect().width + 8, 0));
      const out = { bar: Math.round(bar.getBoundingClientRect().width), with: [rows(), used()] };
      b.querySelector('span:last-child').style.display = 'none';
      out.iconOnly = [rows(), used()];
      b.style.display = 'none';
      out.without = [rows(), used()];
      return out;
    })));
    await context.close();
  }
});
await browser.close();
