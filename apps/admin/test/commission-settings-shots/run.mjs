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
  { stdio: 'inherit' },
);
const dist = join(here, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const f = join(dist, p === '/' ? 'index.html' : p);
  if (!existsSync(f)) return void res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
}).listen(0);
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const press = (page, name) => page.getByRole('button', { name }).click();
/** The first step of a change of the general rate, filled and checked. */
const check = async (page) => {
  await press(page, 'Change General rate');
  await page.getByLabel(/^New rate/).fill('16');
  await page.getByLabel(/^Start day/).fill('2027-03-01');
  await press(page, 'Check change');
  await page.getByRole('heading', { name: /^With the sales/ }).waitFor();
};
/** The same for the seller's deadline, which touches no sales. */
const deadline = async (page) => {
  await press(page, "Change Seller's deadline");
  await page.getByLabel(/^Days before/).fill('5');
  await page.getByLabel(/^Start day/).fill('2026-12-28');
  await press(page, 'Check change');
  await page.getByRole('button', { name: 'Schedule' }).waitFor();
};
/** The first step of other payout days for all sellers, checked. */
const days = async (page) => {
  await press(page, 'Change Payout days');
  await page.getByRole('checkbox', { name: 'Tuesday' }).uncheck();
  await page.getByRole('checkbox', { name: 'Friday' }).check();
  await press(page, 'Check change');
  await page.getByRole('button', { name: 'Schedule' }).waitFor();
};
const CARD_CHANGE = 'Change Hold after courier delivery';
const sellerHold = async (page) => {
  await press(page, CARD_CHANGE);
  await page.getByLabel(/^Days to hold/).fill('21');
  await press(page, 'Check change');
  await page.getByRole('button', { name: 'Schedule' }).waitFor();
};
const sellerView = (page) => press(page, /^View the next change/);
/** A category chosen in the window that adds one, with its points. */
const addCategory = async (page) => {
  await press(page, 'Add category');
  await page.getByRole('combobox', { name: /^Category/ }).click();
  await page.getByRole('option', { name: 'Pantry > Dates' }).click();
  await page.getByLabel('Commission of this category').selectOption('higher');
  await page.getByLabel(/^Percentage points/).fill('2.5');
};
/** Each picture: its name, the case of main.tsx and what is opened first. */
const shots = [
  ['open', 'open'],
  ['pending', 'pending'],
  ['read', 'read'],
  ['change', 'open', (page) => press(page, 'Change General rate')],
  ['exclusive', 'open', (page) => press(page, "Change Seller's exclusive customers")],
  ['review', 'open', check],
  ['deadline', 'open', (page) => press(page, "Change Seller's deadline")],
  ['deadline-review', 'open', deadline],
  ['early', 'early', check],
  ['view', 'pending', (page) => press(page, /^View the next change/)],
  [
    'cancel',
    'pending',
    async (page) => {
      await press(page, /^View the next change/);
      await press(page, /^Cancel change/);
    },
  ],
  ['history', 'pending', (page) => press(page, 'History')],
  ['days', 'open', (page) => press(page, 'Change Payout days')],
  ['days-review', 'open', days],
  ['minimum', 'open', (page) => press(page, 'Change Smallest payout')],
  ['rate', 'rate'],
  ['rate-general', 'rate-general'],
  ['rate-waits', 'rate-waits'],
  ['rate-change', 'rate', (page) => press(page, 'Change the rate')],
  [
    'rate-back',
    'rate',
    async (page) => {
      await press(page, 'Back to the general rate');
      await press(page, 'Check change');
      await page.getByRole('button', { name: 'Schedule' }).waitFor();
    },
  ],
  ['seller', 'seller'],
  ['seller-change', 'seller', (page) => press(page, CARD_CHANGE)],
  ['seller-own', 'seller', (page) => press(page, 'Change Smallest payout')],
  ['seller-review', 'seller', sellerHold],
  ['seller-view', 'seller', sellerView],
  [
    'seller-cancel',
    'seller',
    async (page) => {
      await sellerView(page);
      await press(page, /^Cancel change/);
    },
  ],
  ['seller-history', 'seller', (page) => press(page, 'History')],
  ['approval', 'open', (page) => press(page, 'Change Approval of payouts')],
  [
    'held',
    'held',
    async (page) => {
      await press(page, 'Change Payout days');
      await page.getByRole('checkbox', { name: 'Friday' }).check();
      await press(page, 'Check change');
      await page.getByRole('link', { name: 'Al Noor Grocery' }).waitFor();
    },
  ],
  ['diff', 'diff'],
  ['categories', 'categories'],
  ['categories-none', 'categories-none'],
  ['categories-read', 'categories-read'],
  [
    'categories-pick',
    'categories-none',
    async (page) => {
      await press(page, 'Add category');
      await page.getByRole('combobox', { name: /^Category/ }).click();
    },
  ],
  ['categories-add', 'categories-none', addCategory],
  ['categories-change', 'categories', (page) => press(page, 'Change Meat and poultry')],
  [
    'categories-review',
    'categories-none',
    async (page) => {
      await addCategory(page);
      await press(page, 'Check change');
      await page.getByRole('button', { name: 'Schedule' }).waitFor();
    },
  ],
  ['categories-view', 'categories', (page) => press(page, /^View the next change/)],
  [
    'categories-cancel',
    'categories',
    async (page) => {
      await press(page, /^View the next change/);
      await press(page, /^Cancel change/);
    },
  ],
  ['categories-history', 'categories', (page) => press(page, 'History')],
];
const wanted = process.argv[3]?.split(',');
for (const [name, variant, act] of shots) {
  if (wanted && !wanted.includes(name)) continue;
  for (const [width, scheme] of [
    [1280, 'light'],
    [375, 'light'],
    [768, 'light'],
    [1280, 'dark'],
  ]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 800 },
      colorScheme: scheme,
      reducedMotion: 'reduce',
    });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?v=${variant}`);
    await page.evaluate(
      (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
      scheme,
    );
    await page
      .getByRole('heading', {
        name: /^(Commission and payouts|Commission by category|Commission|Payout terms|What changed)$/,
      })
      .first()
      .waitFor();
    await act?.(page);
    await page.waitForTimeout(150);
    const over = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    );
    if (over) console.log('overflow:', name, width);
    await page.screenshot({
      path: join(out, `${name}-${width}-${scheme}.jpg`),
      type: 'jpeg',
      quality: 80,
      fullPage: act === undefined,
    });
    await ctx.close();
  }
}
await browser.close();
server.close();
