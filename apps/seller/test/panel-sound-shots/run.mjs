import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { serveHarness } from './serve.mjs';

const out = process.argv[2] ?? 'out';
mkdirSync(out, { recursive: true });
const panels = { seller: serveHarness('seller'), admin: serveHarness('admin') };
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch();
const VIEWS = [
  ['seller', 'settings'],
  ['admin', 'settings'],
  ['seller', 'blocked'],
  ['seller', 'signed-out'],
  ['seller', 'offline'],
  ['admin', 'signed-out'],
  ['seller', 'order-one'],
  ['seller', 'order-silenced'],
  ['seller', 'order-many'],
  ['seller', 'order-closed'],
  ['seller', 'order-blocked'],
].filter(([, view]) => view.startsWith(process.argv[3] ?? ''));

async function shoot(panel, view, theme, width) {
  const context = await browser.newContext({
    viewport: { width, height: view === 'settings' ? 860 : 300 },
    colorScheme: theme,
  });
  const page = await context.newPage();
  await page.clock.install();
  await page.goto(`${panels[panel].origin}/orders?s=${view}`);
  await page.evaluate(
    (t) => globalThis.document.documentElement.setAttribute('data-theme', t),
    theme,
  );
  await page.getByRole('button', { name: /^Notifications/ }).waitFor();
  if (view === 'settings') {
    await page.getByRole('button', { name: /^Notifications/ }).click();
    await page.getByRole('button', { name: 'Sound settings' }).click();
    await page.getByRole('button', { name: 'Test sound' }).waitFor();
  } else {
    await page.clock.runFor(view === 'offline' ? 125_000 : 1_000);
    await page.locator('section strong').first().waitFor();
    if (view === 'order-silenced') {
      await page.getByRole('button', { name: /^Silence/ }).click();
      await page.getByRole('button', { name: 'Turn the sound back on' }).waitFor();
    }
  }
  const wide = await page.evaluate(
    () => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth,
  );
  if (wide > 0) console.log(`${panel} ${view} ${width}: ${wide} px too wide`);
  await page.screenshot({ path: join(out, `${panel}-${view}-${width}-${theme}.png`) });
  await context.close();
}

for (const [panel, view] of VIEWS) {
  await Promise.all(
    ['light', 'dark'].flatMap((theme) =>
      [1280, 375].map((width) => shoot(panel, view, theme, width)),
    ),
  );
}
await browser.close();
for (const { server } of Object.values(panels)) server.close();
