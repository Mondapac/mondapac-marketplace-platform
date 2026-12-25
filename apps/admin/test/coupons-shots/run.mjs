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
const browser = await chromium.launch(
  process.env.CHROME_PATH === undefined ? {} : { executablePath: process.env.CHROME_PATH },
);
const nothing = async () => undefined;
const open = (name, item) => async (page) => {
  await page.getByRole('button', { name, exact: true }).first().click();
  if (item !== undefined) await page.getByRole('menuitem', { name: item }).click();
};
async function pick(page, field, option) {
  await page.getByRole('combobox', { name: field }).click();
  await page.getByRole('option', { name: option }).click();
}
async function apology(page) {
  await open('Give to a customer')(page);
  await page.getByRole('radio', { name: /sorry/ }).check({ force: true });
  await pick(page, /^Customer/, /Amina/);
  await pick(page, /^Order/, /MP-7K3D/);
  await pick(page, /^Promotion/, /Sorry/);
  await page.getByLabel('Amount (AUD)').fill('25');
  await page.getByLabel(/^What went wrong/).selectOption({ label: 'Late delivery' });
}
async function gift(page) {
  await open('Give to a customer')(page);
  await pick(page, /^Customer/, /Amina/);
  await pick(page, /^Promotion/, /Sorry/);
  await page.getByLabel(/^A smaller amount/).fill('12');
  await page.getByLabel(/^Number of orders/).fill('2');
}
async function errors(page) {
  await open('Give to a customer')(page);
  await page.getByRole('combobox', { name: /^Promotion/ }).waitFor();
  await page.getByRole('button', { name: 'Give coupon', exact: true }).click();
}
async function bulk(page) {
  await page
    .getByRole('checkbox', { name: /Select Sorry/ })
    .first()
    .click();
  await page
    .getByRole('checkbox', { name: /Select Family/ })
    .first()
    .click();
  await open('Bulk action', 'Cancel coupons…')(page);
}
// name, scenario, text that says it is drawn, what to do then, whole page or the window only.
const views = [
  ['list', 'list', 'Winter soup week', nothing, true],
  ['list-viewer', 'viewer', 'Winter soup week', nothing, true],
  ['list-empty', 'empty', 'No coupons yet', nothing, true],
  ['list-ruling', 'ruling', 'We are waiting for a tax ruling', nothing, true],
  ['new', 'list', 'Winter soup week', open('New coupons'), false],
  ['give-gift-errors', 'ruling', 'Winter soup week', errors, false],
  ['give-gift', 'list', 'Winter soup week', gift, false],
  ['give-apology', 'list', 'Winter soup week', apology, false],
  [
    'cancel',
    'list',
    'Winter soup week',
    open('Actions for Sorry from Mondapac', 'Cancel coupon…'),
    false,
  ],
  ['bulk-cancel', 'list', 'Winter soup week', bulk, false],
  [
    'approve',
    'list',
    'Winter soup week',
    (page) =>
      page
        .getByRole('button', { name: /^Approve/ })
        .first()
        .click(),
    false,
  ],
  [
    'decline',
    'list',
    'Winter soup week',
    (page) =>
      page
        .getByRole('button', { name: /^Decline/ })
        .first()
        .click(),
    false,
  ],
  ['customer-card', 'customer', 'Welcome back', nothing, true],
];
const only = process.argv[3]?.split(',');
const page = await browser.newPage({ deviceScaleFactor: 1 });
const problems = [];
page.on('console', (message) => {
  if (message.type() === 'error') problems.push(message.text());
});
page.on('pageerror', (error) => problems.push(String(error)));
for (const [name, scenario, ready, act, whole] of views) {
  if (only !== undefined && !only.includes(name)) continue;
  for (const width of [1280, 375]) {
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
