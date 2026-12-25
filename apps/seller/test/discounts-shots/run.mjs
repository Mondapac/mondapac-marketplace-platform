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
  ['list', 'list', 'Honey sale', async () => undefined, true],
  ['list-empty', 'empty', 'No discounts yet', async () => undefined, true],
  ['row-menu', 'list', 'Honey sale', menu('Spring 15% off'), false],
  ['pause', 'list', 'Honey sale', menu('Spring 15% off', 'Pause…'), false],
  ['page', 'page', 'Usage', async () => undefined, true],
  ['page-bundle', 'bundle', 'Raw honey 500 g', async () => undefined, true],
  ['page-waiting', 'waiting', 'Usage', async () => undefined, true],
  ['page-rejected', 'rejected', 'Usage', async () => undefined, true],
  ['new-dialog', 'list', 'Honey sale', newDialog, false],
  ['form-code', 'form&type=CART_CODE', 'You receive', filled, true],
  ['form-errors', 'form&type=CART_CODE', 'You receive', create, true],
  ['form-new-seller', 'form&type=SELLER_SALE&new=1', 'You receive', products, false],
  ['form-buy-get', 'form&type=BUY_X_GET_Y', 'You receive', async () => undefined, true],
  ['form-hours', 'form&type=CART_DISCOUNT', 'You receive', hours, true],
  ['form-hours-errors', 'form&type=CART_DISCOUNT', 'You receive', hoursErrors, true],
  ['form-flash', 'form&type=FLASH_SALE', 'You receive', async () => undefined, true],
  ['form-near-expiry', 'form&type=NEAR_EXPIRY_SALE', 'You receive', nearExpiry, true],
  ['form-near-expiry-errors', 'form&type=NEAR_EXPIRY_SALE', 'You receive', create, true],
  ['form-new-customers', 'form&type=NEW_CUSTOMERS', 'You receive', async () => undefined, true],
  ['form-returning', 'form&type=RETURNING_CUSTOMERS', 'You receive', async () => undefined, true],
  ['form-gift', 'form&type=GIFT_WITH_PURCHASE', 'You receive', async () => undefined, true],
  ['form-gift-errors', 'form&type=GIFT_WITH_PURCHASE', 'You receive', create, true],
  ['form-bundle', 'edit', 'Units of Raw honey 500 g', async () => undefined, true],
];
async function newDialog(page) {
  await page.getByRole('button', { name: 'New discount' }).click();
}
const field = (page, name) => page.getByRole('textbox', { name });
async function filled(page) {
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Spring 15% off');
  await field(page, 'Code').fill('SPRING15');
  await field(page, 'Percentage off (%)').fill('15');
  await field(page, 'Total budget (AUD)').fill('2000');
  await field(page, 'Price of one unit (AUD)').fill('25');
  await page.getByRole('textbox', { name: 'Units', exact: true }).fill('2');
  await page.getByRole('button', { name: 'Show what I receive' }).click();
  await page.getByText('Buyer pays').waitFor();
}
async function nearExpiry(page) {
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Last yoghurts of the week');
  await field(page, 'Percentage off (%)').fill('40');
  await page.getByRole('radio', { name: 'Use by' }).click();
  await page.getByLabel('Date', { exact: true }).fill('2027-01-08');
}
async function create(page) {
  await page.getByRole('button', { name: 'Create discount' }).click();
}
async function products(page) {
  await page.getByRole('combobox', { name: /^Products/ }).click();
  await page.getByText('Medjool dates 1 kg').first().waitFor();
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
