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
// name, scenario, widths, what to do first (`page:<id>` opens that Analytics page), and the page of
// a pointer or keyboard state
const views = [
  // The dashboard: seven cards, Analytics highlights and the added cards.
  ['dashboard', 'full', [1440, 1280, 1024, 768, 390]],
  ['dashboard-thin', 'thin', [1440, 390]],
  ['dashboard-empty', 'empty', [1440]],
  ['dashboard-tile-failed', 'tile-failed', [1440, 390]],
  ['dashboard-all-failed', 'all-failed', [1440]],
  ['dashboard-loading', 'loading', [1440, 390]],
  ['dashboard-viewer', 'viewer', [1440]],
  ['dashboard-orders-only', 'orders-only', [1440, 768, 390]],
  ['dashboard-money-only', 'money-only', [1440, 768]],
  ['dashboard-products-only', 'products-only', [1440, 390]],
  ['dashboard-no-card', 'no-card', [1440]],
  ['dashboard-net-partial', 'partial', [1440]],
  ['dashboard-queue-busy', 'na-busy', [1440, 390]],
  ['dashboard-queue-added', 'na-added', [1440, 390]],
  ['dashboard-queue-clear', 'na-clear', [1440]],
  // The added cards below the dashboard (`dashboard` shows them full).
  ['dashboard-added-early', 'added-early', [1440, 390]],
  ['dashboard-added-failed', 'added-failed', [1440, 390]],
  ['dashboard-added-long', 'added-long', [1440, 768, 390]],
  ['dashboard-added-only', 'added-only', [1440, 390]],
  ['dashboard-custom', 'custom', [1440, 390]],
  ['dashboard-custom-refused', 'custom-bad', [1440, 390]],
  // Drill-down: keyboard focus on a status link of Orders by status, and a pointer on a day of
  // the revenue chart (its link column; the tooltip and marker show the hovered day).
  ['analytics-orders-drill-focus', 'full', [1280, 390], 'drill-focus', 'orders'],
  ['dashboard-drill-hover', 'full', [1280], 'drill-hover'],
  // A phone: the first tap on a day shows it, with the tooltip's "View orders" link.
  ['dashboard-drill-tap', 'full', [390], 'drill-tap'],
  // Analytics > Sales, inside the panel shell with its menu.
  ['analytics-sales', 'full', [1440, 1280, 1024, 768, 390], 'page:sales'],
  ['analytics-sales-failed', 'failed', [1440], 'page:sales'],
  ['analytics-sales-category-failed', 'cat-failed', [1440], 'page:sales'],
  ['analytics-sales-loading', 'loading', [1440], 'page:sales'],
  ['analytics-sales-thin', 'sparse', [1440], 'page:sales'],
  ['analytics-sales-empty', 'empty', [1440], 'page:sales'],
  ['analytics-sales-money-only', 'money-only', [1440], 'page:sales'],
  ['analytics-sales-orders-only', 'orders-only', [1440], 'page:sales'],
  ['analytics-sales-range-refused', 'custom-bad', [390], 'page:sales'],
  // Analytics > Orders and Sellers.
  ['analytics-orders', 'full', [1440, 1280, 768, 390], 'page:orders'],
  ['analytics-orders-failed', 'ops-failed', [1440], 'page:orders'],
  ['analytics-orders-loading', 'loading', [1440], 'page:orders'],
  ['analytics-orders-thin', 'thin', [1440], 'page:orders'],
  ['analytics-orders-empty', 'empty', [1440], 'page:orders'],
  ['analytics-sellers', 'full', [1440, 1280, 768, 390], 'page:sellers'],
  ['analytics-sellers-sign-ups-few', 'sign-ups-few', [1440, 390], 'page:sellers'],
  ['analytics-sellers-failed', 'ops-failed', [1440], 'page:sellers'],
  ['analytics-sellers-counts-failed', 'counts-failed', [1440], 'page:sellers'],
  ['analytics-sellers-loading', 'loading', [1440], 'page:sellers'],
  ['analytics-sellers-empty', 'empty', [1440], 'page:sellers'],
  ['analytics-sellers-money-only', 'money-only', [1440], 'page:sellers'],
  ['analytics-sellers-orders-only', 'orders-only', [1440], 'page:sellers'],
  ['analytics-sellers-sellers-only', 'sellers-only', [1440], 'page:sellers'],
  // Analytics > Catalogue and Analytics > Customers.
  ['analytics-catalogue', 'full', [1440, 1280, 1024, 768, 390], 'page:catalogue'],
  ['analytics-catalogue-one-failed', 'one-failed', [1440], 'page:catalogue'],
  ['analytics-catalogue-loading', 'loading', [1440], 'page:catalogue'],
  ['analytics-catalogue-thin', 'p2-thin', [1440], 'page:catalogue'],
  ['analytics-catalogue-products-only', 'products-only', [1440], 'page:catalogue'],
  ['analytics-catalogue-certificates-only', 'certificates-only', [1440], 'page:catalogue'],
  ['analytics-customers', 'full', [1440, 1280, 1024, 768, 390], 'page:customers'],
  ['analytics-customers-one-failed', 'one-failed', [1440], 'page:customers'],
  ['analytics-customers-loading', 'loading', [1440], 'page:customers'],
  ['analytics-customers-thin', 'p2-thin', [1440], 'page:customers'],
  ['analytics-customers-orders-only', 'orders-only', [1440], 'page:customers'],
  ['analytics-customers-reviews-only', 'reviews-only', [1440], 'page:customers'],
  // Analytics > Delivery costs: the report with the costs to check above it.
  ['analytics-delivery', 'full', [1440, 1280, 1024, 768, 390], 'page:delivery-costs'],
  ['analytics-delivery-none', 'dc-none', [1440, 390], 'page:delivery-costs'],
  ['analytics-delivery-check-failed', 'dc-check-failed', [1440, 390], 'page:delivery-costs'],
  ['analytics-delivery-report-only', 'dc-report-only', [1440], 'page:delivery-costs'],
  ['analytics-delivery-loading', 'loading', [1440], 'page:delivery-costs'],
  ['analytics-delivery-failed', 'failed', [1440], 'page:delivery-costs'],
  ['analytics-delivery-empty', 'empty', [1440], 'page:delivery-costs'],
  ['analytics-delivery-range-refused', 'custom-bad', [390], 'page:delivery-costs'],
  // Analytics > Finance and Marketing.
  ['analytics-finance', 'full', [1440, 1280, 1024, 768, 390], 'page:finance'],
  ['analytics-finance-gst-waiting', 'gst-waiting', [1440, 390], 'page:finance'],
  ['analytics-finance-gst-unregistered', 'gst-unregistered', [1440], 'page:finance'],
  ['analytics-finance-gst-failed', 'gst-failed', [1440, 390], 'page:finance'],
  ['analytics-finance-too-early', 'net-too-early', [1440, 390], 'page:finance'],
  ['analytics-finance-missing', 'partial', [1440], 'page:finance'],
  ['analytics-finance-history', 'net-history', [1440], 'page:finance'],
  ['analytics-finance-not-ready', 'net-not-ready', [1440], 'page:finance'],
  ['analytics-finance-failed', 'failed', [1440], 'page:finance'],
  ['analytics-finance-holds-failed', 'holds-failed', [1440], 'page:finance'],
  ['analytics-finance-loading', 'loading', [1440], 'page:finance'],
  ['analytics-finance-empty', 'empty', [1440], 'page:finance'],
  ['analytics-finance-viewer', 'viewer', [1440, 390], 'page:finance'],
  ['analytics-finance-money-only', 'money-only', [1440], 'page:finance'],
  ['analytics-finance-disputes-only', 'disputes-only', [1440], 'page:finance'],
  // Analytics > Tax: Mondapac's own GST and the sellers'.
  ['analytics-tax', 'full', [1440, 1024, 390], 'page:tax'],
  ['analytics-tax-incomplete', 'tax-incomplete', [1440, 390], 'page:tax'],
  ['analytics-tax-not-claimed', 'tax-not-claimed', [1440, 390], 'page:tax'],
  ['analytics-tax-waiting', 'tax-waiting', [1440, 390], 'page:tax'],
  ['analytics-tax-not-registered', 'tax-not-registered', [1440, 390], 'page:tax'],
  ['analytics-tax-unknown', 'tax-unknown', [1440], 'page:tax'],
  ['analytics-tax-history', 'tax-history', [1440], 'page:tax'],
  ['analytics-tax-loading', 'loading', [1440], 'page:tax'],
  ['analytics-tax-failed', 'failed', [1440], 'page:tax'],
  ['analytics-marketing', 'full', [1440, 1280, 1024, 768, 375], 'page:marketing'],
  ['analytics-marketing-all', 'mk-all', [1280, 768, 375], 'page:marketing'],
  ['analytics-marketing-points', 'mk-points', [1280, 375], 'page:marketing'],
  ['analytics-marketing-points-few', 'mk-points-few', [1280, 375], 'page:marketing'],
  ['analytics-marketing-preparing', 'mk-preparing', [1280, 375], 'page:marketing'],
  ['analytics-marketing-empty', 'mk-empty', [1280], 'page:marketing'],
  ['analytics-marketing-held-back', 'mk-held-back', [1280, 375], 'page:marketing'],
  ['analytics-marketing-referrals-few', 'mk-ref-few', [1280, 768, 375], 'page:marketing'],
  ['analytics-marketing-referrals-one', 'mk-ref-one', [1280, 375], 'page:marketing'],
  ['analytics-marketing-referrals-failed', 'mk-ref-failed', [1280, 375], 'page:marketing'],
  ['analytics-marketing-program', 'mk-all', [1280, 768, 375], 'page:marketing'],
  ['analytics-marketing-program-held', 'mk-pp-held', [1280, 375], 'page:marketing'],
  ['analytics-marketing-program-closed', 'mk-pp-closed', [1280, 375], 'page:marketing'],
  ['analytics-marketing-program-owed-held', 'mk-pp-owed-held', [1280, 375], 'page:marketing'],
  ['analytics-marketing-program-closed-few', 'mk-pp-closed-few', [1280, 375], 'page:marketing'],
  ['analytics-marketing-program-few', 'mk-pp-few', [1280, 375], 'page:marketing'],
  ['analytics-marketing-program-failed', 'mk-pp-failed', [1280], 'page:marketing'],
  ['analytics-marketing-thin', 'p2-thin', [1280, 375], 'page:marketing'],
  ['analytics-marketing-failed', 'p2-failed', [1280], 'page:marketing'],
  ['analytics-marketing-loading', 'loading', [1280], 'page:marketing'],
];
// SHOTS_ONLY: a comma-separated list of view names to take (all when unset).
const only = process.env.SHOTS_ONLY?.split(',');
for (const scheme of ['light', 'dark']) {
  for (const [name, scenario, widths, action, pageOf] of views) {
    if (only !== undefined && !only.includes(name)) continue;
    for (const width of widths) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
        hasTouch: action === 'drill-tap',
      });
      const page = await ctx.newPage();
      const analytics = action?.startsWith('page:')
        ? action.slice('page:'.length)
        : (pageOf ?? null);
      await page.goto(
        `http://localhost:${port}/?s=${scenario}${analytics === null ? '' : `&page=${analytics}`}`,
      );
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByRole('heading', { level: 1 }).first().waitFor();
      await page.waitForTimeout(500);
      if (action === 'drill-focus') {
        // A Tab first, so the browser shows focus as it does for a keyboard user.
        await page.keyboard.press('Tab');
        await page.getByRole('link', { name: /^View orders: Delivered/ }).focus();
        await page.waitForTimeout(200);
      }
      if (action === 'drill-hover') {
        const day = page.locator('svg a[data-point-link]').nth(4);
        await day.scrollIntoViewIfNeeded();
        await day.hover();
        await page.waitForTimeout(200);
      }
      if (action === 'drill-tap') {
        const day = page.locator('svg a[data-point-link]').nth(4);
        await day.scrollIntoViewIfNeeded();
        await day.tap();
        await page.waitForTimeout(200);
      }
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      // A headline figure stays on one line, whatever its length.
      const wrapped = await page.evaluate(() =>
        [...globalThis.document.querySelectorAll('[data-kpi-card] .text-2xl')]
          .filter((node) => node.getClientRects().length > 1 || node.offsetHeight > 40)
          .map((node) => node.textContent),
      );
      if (wrapped.length > 0) console.log('  figures on two lines:', wrapped.join(', '));
      // A pointer state is taken in the viewport: a full-page capture resizes it and drops hover.
      const pointer = action === 'drill-hover' || action === 'drill-tap';
      // SHOTS_ELEMENT: a selector; only that element is captured (a card, not the whole page).
      if (process.env.SHOTS_ELEMENT) {
        await page
          .locator(process.env.SHOTS_ELEMENT)
          .screenshot({ path: join(out, `${name}-${width}-${scheme}.png`) });
      } else {
        await page.screenshot({
          path: join(out, `${name}-${width}-${scheme}.png`),
          fullPage: !pointer,
        });
      }
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
