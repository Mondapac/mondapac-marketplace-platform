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
const dist = join(here, 'dist');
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
const { chromium } = requireFrom(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch();
const menu = (name, item) => async (page) => {
  await page.getByRole('button', { name: `Actions for ${name}` }).click();
  if (item !== undefined) await page.getByRole('menuitem', { name: item }).click();
};
// name, scenario, text that says it is drawn, what to do then, whole page or the window only.
const views = [
  ['list', 'list', 'Local Produce Week', async () => undefined, true],
  ['list-viewer', 'viewer', 'Local Produce Week', async () => undefined, true],
  ['list-empty', 'empty', 'No promotions yet', async () => undefined, true],
  ['row-menu', 'list', 'Local Produce Week', menu('Spring 15% off'), false],
  ['pause', 'list', 'Local Produce Week', menu('Spring 15% off', 'Pause…'), false],
  ['budget', 'campaign', 'Local Produce Week', budget, false],
  ['page', 'page', 'Rule', async () => undefined, true],
  ['page-seller', 'seller', 'Rule', async () => undefined, true],
  ['page-near-expiry', 'near-expiry', 'Rule', async () => undefined, true],
  ['page-new-customers', 'new-customers', 'Rule', async () => undefined, true],
  ['page-sellers-tab', 'campaign', 'Kuraby Fresh Halal', async () => undefined, true],
  ['page-activity', 'activity', 'Budget changed', async () => undefined, true],
  ['reviews', 'reviews', 'Organic honey 20% off', async () => undefined, true],
  ['reviews-empty', 'reviews-empty', 'Nothing to review', async () => undefined, true],
  ['review-panel', 'reviews', 'Organic honey 20% off', review('Organic honey 20% off'), false],
  ['review-panel-live', 'reviews', 'Organic honey 20% off', review('Buy 2 bread, 3rd free'), false],
  ['review-changed', 'reviews', 'Organic honey 20% off', changed, false],
  [
    'review-decided',
    'reviews-decided',
    'Organic honey 20% off',
    review('Organic honey 20% off'),
    false,
  ],
  ['review-reject', 'reviews', 'Organic honey 20% off', reject, false],
  ['review-bulk', 'reviews', 'Organic honey 20% off', bulk, false],
  ['page-waiting', 'waiting', 'Waiting for a second admin', async () => undefined, true],
  [
    'page-raised',
    'raised',
    'A larger budget waits for a second admin',
    async () => undefined,
    true,
  ],
  [
    'waiting-decline',
    'waiting',
    'Waiting for a second admin',
    (page) => page.getByRole('button', { name: 'Decline…' }).click(),
    false,
  ],
  ['page-rejected', 'rejected', 'Rule', async () => undefined, true],
  ['new-dialog', 'list', 'Local Produce Week', newDialog, false],
  ['form-code', 'form&type=CART_CODE', 'Try a cart', filled, true],
  ['form-errors', 'form&type=CART_CODE', 'Try a cart', create, true],
  ['form-tiers', 'form&type=TIERED_CART', 'Try a cart', async () => undefined, true],
  ['form-campaign', 'form&type=CO_FUNDED_CAMPAIGN', 'Try a cart', async () => undefined, true],
  ['form-group', 'form&type=CUSTOMER_GROUP', 'Try a cart', async () => undefined, true],
  ['form-delivery', 'form&type=FREE_SHIPPING', 'Try a cart', async () => undefined, true],
  ['form-hours', 'form&type=CART_DISCOUNT', 'Try a cart', hours, true],
  ['form-hours-errors', 'form&type=CART_DISCOUNT', 'Try a cart', hoursErrors, true],
  ['form-flash', 'form&type=FLASH_SALE', 'Try a cart', async () => undefined, true],
  ['form-gift', 'form&type=GIFT_WITH_PURCHASE', 'Try a cart', async () => undefined, true],
  ['form-gift-errors', 'form&type=GIFT_WITH_PURCHASE', 'Try a cart', create, true],
  ['form-category', 'form&type=CART_CODE', 'Try a cart', goods('Categories', 'Spices'), true],
  ['form-brand', 'form&type=CART_DISCOUNT', 'Try a cart', goods('Brands', 'Zar'), true],
  [
    'form-collection',
    'form&type=CART_DISCOUNT',
    'Try a cart',
    goods('Collections', 'Ramadan picks'),
    true,
  ],
  ['form-goods-open', 'form&type=CART_DISCOUNT', 'Try a cart', goods('Categories'), false],
  ['form-edit', 'edit', 'Try a cart', async () => undefined, true],
  ['codes', 'codes', 'Unique codes', generate, false],
];
function review(name) {
  return async (page) => {
    await page.getByRole('button', { name: `Review ${name}` }).click();
    await page.getByRole('dialog').getByText('Rule').waitFor();
  };
}
async function changed(page) {
  await review('Organic honey 20% off')(page);
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.getByRole('button', { name: 'Reload' }).waitFor();
}
async function reject(page) {
  await review('Organic honey 20% off')(page);
  await page.getByRole('button', { name: 'Reject…' }).click();
  await page.getByRole('radio', { name: 'Other' }).check({ force: true });
  await page.getByRole('button', { name: 'Reject promotion' }).click();
}
async function bulk(page) {
  await page
    .getByRole('checkbox', { name: /Organic honey/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Bulk action' }).click();
  await page.getByRole('menuitem', { name: 'Approve…' }).click();
}
async function newDialog(page) {
  await page.getByRole('button', { name: 'New promotion' }).click();
}
const field = (page, name) => page.getByRole('textbox', { name, exact: true });
async function filled(page) {
  await field(page, 'Name').fill('Spring 15% off');
  await field(page, 'Code').fill('SPRING15');
  await field(page, 'Percentage off (%)').fill('15');
  await field(page, 'Total budget (AUD)').fill('2000');
  await page.getByRole('button', { name: 'Try this cart' }).click();
  await page.getByText('Buyer pays').waitFor();
}
function goods(kind, pick) {
  return async (page) => {
    await field(page, 'Percentage off (%)').fill('10');
    await page.getByRole('combobox', { name: 'Applies to' }).selectOption({ label: kind });
    await page.getByRole('combobox', { name: `Add to ${kind}` }).click();
    if (pick === undefined) return;
    await page.getByRole('option', { name: pick }).click();
    await page.getByRole('button', { name: 'Done' }).click();
  };
}
async function create(page) {
  await page.getByRole('button', { name: 'Create promotion' }).click();
}
async function generate(page) {
  await page.getByRole('button', { name: 'Generate more…' }).click();
  await page.getByRole('textbox', { name: 'How many codes' }).fill('100');
  await page.getByRole('textbox', { name: 'Orders per code' }).fill('5');
  await page.getByRole('textbox', { name: 'Orders per customer with the same code' }).fill('2');
}
async function budget(page) {
  await page.getByRole('tab', { name: 'Overview' }).click();
  await page.getByRole('button', { name: 'Change budget…' }).click();
  await page.getByRole('textbox', { name: 'New total budget (AUD)' }).fill('4000');
}
async function hours(page) {
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Tuesday night');
  await page.getByRole('textbox', { name: 'Percentage off (%)' }).fill('10');
  await page.getByRole('switch', { name: 'Only on certain days or hours' }).click();
  for (const day of ['Monday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']) {
    await page.getByRole('checkbox', { name: day }).click();
  }
  await page.getByLabel('From', { exact: true }).fill('22:00');
  await page.getByLabel('To', { exact: true }).fill('02:00');
}
async function hoursErrors(page) {
  await page.getByRole('switch', { name: 'Only on certain days or hours' }).click();
  await create(page);
}
const only = process.argv[3]?.split(',');
const page = await browser.newPage({ deviceScaleFactor: 1 });
const problems = [];
page.on('console', (message) => {
  if (message.type() === 'error') problems.push(message.text());
});
page.on('pageerror', (error) => problems.push(String(error)));
for (const [name, scenario, ready, act, whole] of views) {
  if (only !== undefined && !only.includes(name)) continue;
  for (const width of [1280, 768, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`http://localhost:${port}/?s=${scenario}`);
    await page.getByText(ready).first().waitFor();
    await act(page);
    const wide = await page.evaluate(
      () =>
        globalThis.document.documentElement.scrollWidth -
        globalThis.document.documentElement.clientWidth,
    );
    if (wide > 0) problems.push(`${name} at ${width}: ${wide}px wider than the window`);
    for (const scheme of ['light', 'dark']) {
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.waitForTimeout(250);
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: whole });
    }
  }
}
await browser.close();
server.close();
if (problems.length > 0) {
  console.error([...new Set(problems)].join('\n'));
  process.exitCode = 1;
}
