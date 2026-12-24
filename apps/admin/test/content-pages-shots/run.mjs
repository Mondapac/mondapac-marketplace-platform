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
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const shots = [
  ['list', '#list', (p) => p.getByText('Ramadan specials').waitFor()],
  [
    'list-filtered',
    '#list',
    async (p) => {
      await p.getByText('Ramadan specials').waitFor();
      await p
        .locator('button', { hasText: /^Draft/ })
        .first()
        .click();
      await p.getByText('Eid opening hours').first().waitFor();
    },
  ],
  [
    'list-none',
    '#list',
    async (p) => {
      await p.getByText('Ramadan specials').waitFor();
      await p.getByLabel('Search pages').fill('zzz');
      await p.getByText('No pages match').waitFor();
    },
  ],
  [
    'list-row-menu',
    '#list',
    async (p) => {
      await p.getByText('Ramadan specials').first().waitFor();
      await p.getByRole('button', { name: 'Actions for Ramadan specials' }).first().click();
      await p.getByRole('menuitem', { name: 'View on site' }).waitFor();
    },
  ],
  [
    'list-row-menu-draft',
    '#list',
    async (p) => {
      await p.getByText('Ramadan specials').first().waitFor();
      await p.getByRole('button', { name: 'Actions for Eid opening hours' }).first().click();
      await p.getByRole('menuitem', { name: 'Delete' }).waitFor();
    },
  ],
  [
    'list-delete',
    '#list',
    async (p) => {
      await p.getByText('Ramadan specials').first().waitFor();
      await p.getByRole('button', { name: 'Actions for Eid opening hours' }).first().click();
      await p.getByRole('menuitem', { name: 'Delete' }).click();
      await p.getByLabel(/Type the page title/).fill('Eid opening hours');
    },
  ],
  [
    'list-archive',
    '#list',
    async (p) => {
      await p.getByText('Ramadan specials').first().waitFor();
      await p.getByRole('button', { name: 'Actions for Ramadan specials' }).first().click();
      await p.getByRole('menuitem', { name: 'Archive' }).click();
      await p.getByLabel(/Send buyers to/).waitFor();
    },
  ],
  [
    'list-filter',
    '#list',
    async (p) => {
      await p.getByText('Ramadan specials').first().waitFor();
      await p
        .getByRole('button', { name: /^Filter/ })
        .first()
        .click();
      await p.getByText('Last changed').first().waitFor();
    },
  ],
  [
    'list-selected',
    '#list',
    async (p) => {
      await p.getByText('Ramadan specials').first().waitFor();
      await p.getByRole('checkbox', { name: 'Select Ramadan specials' }).first().check();
      await p.getByRole('button', { name: 'Bulk action' }).first().click();
      await p.getByRole('menuitem', { name: 'Export…' }).waitFor();
    },
  ],
  ['list-readonly', '#readonly', (p) => p.getByText('Ramadan specials').first().waitFor()],
  ['list-empty', '#empty', (p) => p.getByText('No pages yet').waitFor()],
  ['list-error', '#failed', (p) => p.getByText(/could not be loaded/).waitFor()],
  ['new', '#new', (p) => p.getByRole('radio', { name: /Blank/ }).waitFor()],
  [
    'new-copy',
    '#new-copy',
    (p) => p.getByLabel('Page title').and(p.locator('[value^="Copy of"]')).waitFor(),
  ],
  [
    'new-blank',
    '#new',
    async (p) => {
      await p.getByRole('radio', { name: /Blank/ }).click();
      await p.getByRole('radio', { name: /Info page/ }).waitFor();
    },
  ],
  [
    'new-filled',
    '#new',
    async (p) => {
      await p.getByRole('radio', { name: /Blank/ }).click();
      await p.getByRole('radio', { name: /Campaign landing/ }).click();
      await p.getByLabel('Page title').fill('Ramadan specials');
      await p.getByLabel('Linked category').selectOption('c1');
    },
  ],
  [
    'new-errors',
    '#new',
    async (p) => {
      await p.getByRole('radio', { name: /Blank/ }).click();
      await p.getByRole('radio', { name: /Info page/ }).click();
      await p.getByLabel('Address').fill('cart');
      await p.getByRole('button', { name: 'Create draft' }).click();
      await p.getByText('Enter a title.').waitFor();
    },
  ],
];
for (const scheme of ['light', 'dark']) {
  for (const width of (process.env.WIDTHS ?? '1280,768,375').split(',').map(Number)) {
    for (const [name, hash, ready] of shots.filter(
      ([n]) => !process.env.ONLY || process.env.ONLY.split(',').includes(n),
    )) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/${hash}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await ready(page);
      await page.waitForTimeout(250);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: true });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
