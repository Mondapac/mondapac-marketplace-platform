import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.argv[2] ?? join(here, 'out');
mkdirSync(out, { recursive: true });
const vitePath = process.env.VITE_PATH;
if (!vitePath) throw new Error('set VITE_PATH to the vite package folder');
execFileSync(
  'node',
  [join(vitePath, 'bin/vite.js'), 'build', '--config', join(here, 'vite.config.mjs')],
  { stdio: 'inherit', env: process.env },
);
const dist = process.env.SHOTS_DIST ?? join(here, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const f = join(dist, p === '/' || !extname(p) ? 'index.html' : p);
  if (!existsSync(f)) {
    res.writeHead(404).end();
    return;
  }
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
}).listen(0);
const port = server.address().port;
const requireFrom = createRequire(import.meta.url);
const { chromium } = process.env.PLAYWRIGHT_PATH
  ? requireFrom(process.env.PLAYWRIGHT_PATH)
  : requireFrom('playwright');
const browser = await chromium.launch();
// name, scenario: the dashboard with every card, a withheld net earnings, one day of data, no sales
const views = [
  ['seller-dashboard', 'full', [1280, 768, 375, 360]],
  ['seller-dashboard-withheld', 'withheld', [1280]],
  // No task waits: one short row, the goal beside the chart, no hole.
  ['seller-needs-action-clear', 'na-clear', [1280, 768, 375]],
  // Inside the panel shell: the open menu leaves 984 px at 1280 and 472 px at 768.
  ['seller-dashboard-menu', 'full&menu=1', [1280, 768]],
  ['seller-needs-action-clear-menu', 'na-clear&menu=1', [1280, 768]],
  // The health notice of a store at risk and an unhealthy one.
  ['seller-dashboard-at-risk', 'at-risk', [1280, 375]],
  ['seller-dashboard-unhealthy', 'unhealthy', [1280]],
  // Members with fewer keys: no stock watch, only the earnings, no card at all.
  ['seller-dashboard-no-stock', 'no-stock', [1280]],
  ['seller-dashboard-earnings-only', 'earnings-only', [1280]],
  ['seller-dashboard-no-figures', 'no-figures', [1280]],
  ['seller-dashboard-no-figures-clear', 'no-figures-clear', [1280, 375]],
  ['seller-dashboard-sparse', 'sparse', [1280]],
  ['seller-dashboard-empty', 'empty', [1280]],
  ['seller-dashboard-custom', 'custom', [1280, 768, 375, 360]],
  ['seller-dashboard-custom-refused', 'custom-bad', [1280, 768, 375, 360]],
  // A custom range with no paid order: zero figures, the change reads no-sales.
  ['seller-dashboard-custom-empty', 'custom-empty', [1280, 768, 375]],
  // The Export menu open on the full dashboard.
  ['seller-dashboard-export-menu', 'full', [1280, 768, 375, 360], 'export'],
  // The download is refused (403): one toast, then the Export button goes away.
  ['seller-dashboard-export-denied', 'denied', [1280, 375], 'denied'],
  // Dashboards v2 phase 2: the Monthly goal card with no goal yet (forecast not enough data),
  // failed, read-only, and its Edit goal dialog open.
  ['seller-dashboard-goal-none', 'goal-none', [1280, 768, 375]],
  ['seller-dashboard-goal-failed', 'goal-failed', [1280, 375]],
  ['seller-dashboard-goal-read-only', 'goal-read-only', [1280]],
  ['seller-dashboard-goal-dialog', 'full', [1280, 375], 'goal'],
  // Drill-down: keyboard focus on the Paid orders card link. The seller orders list reads no
  // filter from the address yet, so the link stays the plain list (FE-20261125-dashboard-drill-seller-orders).
  ['seller-dashboard-drill-focus', 'full', [1280, 375], 'drill-focus'],
  // "Get ready to sell": just approved, half done, and hidden to one line.
  ['seller-dashboard-get-ready-new', 'get-ready-new', [1280, 375]],
  ['seller-dashboard-get-ready', 'get-ready', [1280, 768, 375]],
  ['seller-dashboard-get-ready-long', 'get-ready-long', [375]],
  ['seller-dashboard-get-ready-hidden', 'get-ready-hidden', [1280, 375]],
];
// SHOTS_ONLY: a comma-separated list of view names to take (all when unset).
const only = process.env.SHOTS_ONLY?.split(',');
for (const scheme of ['light', 'dark']) {
  for (const [name, scenario, widths, action] of views) {
    if (only !== undefined && !only.includes(name)) continue;
    for (const width of widths) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/?s=${scenario}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByRole('heading', { name: 'Dashboard' }).first().waitFor();
      await page.waitForTimeout(500);
      if (action === 'denied') {
        await page.getByRole('button', { name: 'Export' }).click();
        await page.getByRole('menuitem', { name: /CSV/ }).click();
        await page.getByText(/can't export this report/).waitFor();
        await page.waitForTimeout(200);
      }
      if (action === 'goal') {
        await page.getByRole('button', { name: 'Edit goal' }).click();
        await page.waitForTimeout(200);
      }
      if (action === 'drill-focus') {
        await page.keyboard.press('Tab');
        await page.locator('[data-kpi-card] a[href="/orders"]').first().focus();
        await page.waitForTimeout(200);
      }
      if (action === 'export') {
        await page.getByRole('button', { name: 'Export' }).click();
        await page.waitForTimeout(200);
      }
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      // SHOTS_ELEMENT: a selector; only that element is captured (a card, not the whole page).
      if (process.env.SHOTS_ELEMENT) {
        await page
          .locator(process.env.SHOTS_ELEMENT)
          .screenshot({ path: join(out, `${name}-${width}-${scheme}.png`) });
      } else {
        await page.screenshot({
          path: join(out, `${name}-${width}-${scheme}.png`),
          fullPage: true,
        });
      }
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
