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
/** The Counter screen: a tablet both ways and a phone, after Start is tapped (not in `counter-start`). */
const COUNTER = [
  'start',
  'calm',
  'dim',
  'blocked',
  'one',
  'many',
  'fulfilment',
  'silenced',
  'signed-out',
  'offline',
];
const SIZES = [
  [1180, 820],
  [820, 1180],
  [375, 780],
];

async function shootCounter(view, theme, [width, height]) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: theme,
    // The background changes slowly; a picture taken half way shows neither colour.
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await page.clock.install();
  await page.goto(`${panels.seller.origin}/counter?s=counter-${view}`);
  await page.evaluate(
    (t) => globalThis.document.documentElement.setAttribute('data-theme', t),
    theme,
  );
  if (view !== 'start') {
    await page.getByRole('button', { name: 'Start' }).click();
    await page.clock.runFor(view === 'offline' ? 125_000 : 2_000);
    if (view === 'silenced') await page.getByRole('button', { name: /^Silence/ }).click();
  }
  const wide = await page.evaluate(
    () => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth,
  );
  if (wide > 0) console.log(`counter ${view} ${width}: ${wide} px too wide`);
  await page.screenshot({ path: join(out, `counter-${view}-${width}-${theme}.png`) });
  await context.close();
}

for (const view of COUNTER.filter((name) => `counter-${name}`.startsWith(process.argv[3] ?? ''))) {
  await Promise.all(
    SIZES.flatMap((size) => ['light', 'dark'].map((theme) => shootCounter(view, theme, size))),
  );
}
await browser.close();
for (const { server } of Object.values(panels)) server.close();
