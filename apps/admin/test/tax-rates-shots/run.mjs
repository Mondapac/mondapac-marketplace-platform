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
const menu = async (page, name, item) => {
  await page.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: item }).click();
};
const DRAFT = 'Free delivery tax trial';
/** Each picture: its name, the case of main.tsx and what is opened first. */
const shots = [
  ['empty', 'empty'],
  ['zz', 'zz'],
  ['list', 'versions'],
  ['read', 'read'],
  [
    'menu',
    'versions',
    (page) => page.getByRole('button', { name: `Actions for ${DRAFT}` }).click(),
  ],
  ['new', 'versions', (page) => page.getByRole('button', { name: 'New version' }).click()],
  [
    'new-errors',
    'versions',
    async (page) => {
      await page.getByRole('button', { name: 'New version' }).click();
      await page.getByRole('button', { name: 'Save draft' }).click();
    },
  ],
  [
    'new-start',
    'versions',
    async (page) => {
      await page.getByRole('button', { name: 'New version' }).click();
      await page.getByLabel('Name').fill('Rates from January');
      await page.getByLabel('Start day').fill('2026-12-01');
      await page.getByRole('button', { name: 'Save draft' }).click();
    },
  ],
  [
    'new-refused',
    'versions',
    async (page) => {
      await page.getByRole('button', { name: 'New version' }).click();
      await page.getByLabel('Name').fill('The rates are taken');
      await page.getByLabel('Start day').fill('2027-12-01');
      await page.getByRole('button', { name: 'Save draft' }).click();
      await page.getByRole('alert').first().waitFor();
    },
  ],
  [
    'new-now',
    'versions',
    async (page) => {
      await page.getByRole('button', { name: 'New version' }).click();
      await page.getByRole('radio', { name: /As soon as/ }).click();
    },
  ],
  [
    'schedule-refused',
    'versions',
    async (page) => {
      await menu(page, DRAFT, 'Schedule…');
      await page.getByLabel(/^Reason/).fill('The start is taken here.');
      await page.getByRole('button', { name: 'Schedule', exact: true }).click();
      await page.getByRole('button', { name: 'Edit draft' }).waitFor();
    },
  ],
  ['long', 'long'],
  ['long-schedule', 'long', (page) => menu(page, 'FreeDeliveryTaxTrial'.repeat(4), 'Schedule…')],
  ['schedule', 'versions', (page) => menu(page, DRAFT, 'Schedule…')],
  [
    'code',
    'versions',
    async (page) => {
      await menu(page, DRAFT, 'Schedule…');
      await page.getByLabel(/^Reason/).fill('Agreed with the tax adviser.');
      await page.getByRole('button', { name: 'Schedule', exact: true }).click();
      await page.getByText('Confirm it is you').waitFor();
    },
  ],
  ['cancel', 'versions', (page) => menu(page, 'Rates from July 2027', 'Cancel version…')],
  ['discard', 'versions', (page) => menu(page, DRAFT, 'Discard…')],
  ['view', 'versions', (page) => menu(page, 'Rates from July 2027', 'View')],
  [
    'try',
    'versions',
    async (page) => {
      await page.getByRole('button', { name: 'Try an amount' }).click();
      await page.getByLabel(/^Price with tax/).fill('11.00');
      await page.getByRole('button', { name: 'Work it out' }).click();
      await page.getByTestId('tax-tried').waitFor();
    },
  ],
];
const wanted = process.argv[3]?.split(',');
for (const [name, variant, act] of shots) {
  if (wanted && !wanted.includes(name)) continue;
  for (const [width, scheme] of [
    [1280, 'light'],
    [390, 'light'],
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
    await page.getByRole('heading', { name: 'Tax rates' }).waitFor();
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
