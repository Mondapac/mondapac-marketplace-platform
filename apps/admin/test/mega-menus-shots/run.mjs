/* global document, window */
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
const editor = (p) => p.getByRole('heading', { name: 'Main menu' }).waitFor();
const press = (p, name) => p.getByRole('button', { name, exact: true }).click();
const addType = async (p, type, combobox) => {
  await editor(p);
  await press(p, 'Gift ideas');
  await p.getByRole('button', { name: 'Add items' }).last().click();
  await p.getByRole('radio', { name: type }).click();
  if (combobox !== undefined) {
    await p.getByRole('dialog').getByRole('combobox').first().click();
    await p.getByRole('option').first().click();
    await p.getByRole('option').nth(1).click();
  }
};
const shots = [
  ['list', '#list', (p) => p.getByText('Ramadan 2027').waitFor()],
  ['list-empty', '#list-empty', (p) => p.getByText('No mega menus yet').waitFor()],
  [
    'new',
    '#list',
    async (p) => {
      await press(p, 'New mega menu');
      await p.getByRole('radio', { name: 'A copy of another menu' }).click();
    },
  ],
  ['editor', '#editor', editor],
  [
    'editor-column',
    '#editor',
    async (p) => {
      await editor(p);
      await press(p, 'Plan it');
      await p.getByRole('switch', { name: 'Show Offers to buyers' }).click();
    },
  ],
  [
    'editor-auto',
    '#editor',
    async (p) => {
      await editor(p);
      await press(p, 'Lamb');
    },
  ],
  [
    'editor-tiles',
    '#editor',
    async (p) => {
      await editor(p);
      await press(p, 'Gift ideas');
    },
  ],
  ['editor-missing', '#missing', editor],
  ['editor-readonly', '#readonly', editor],
  ['add-page', '#editor', (p) => addType(p, 'Page', true)],
  ['add-category', '#editor', (p) => addType(p, 'Category', true)],
  ['add-product', '#editor', (p) => addType(p, 'Product', true)],
  [
    'add-custom',
    '#editor',
    async (p) => {
      await addType(p, 'Custom link');
      await p.getByRole('dialog').getByLabel('Label').fill('Recipe ideas');
      await p.getByRole('dialog').getByLabel('Link', { exact: true }).fill('http://example.com');
      await p.getByRole('button', { name: 'Add 1 item' }).click();
    },
  ],
  [
    'edit-tile',
    '#editor',
    async (p) => {
      await editor(p);
      await press(p, 'Gift ideas');
      await press(p, 'Edit Lamb leg steaks');
    },
  ],
  [
    'banner',
    '#editor',
    async (p) => {
      await editor(p);
      await press(p, 'Edit banner');
    },
  ],
  [
    'preview',
    '#editor',
    async (p) => {
      await editor(p);
      await press(p, 'Preview');
      await p.getByTestId('menu-preview').waitFor();
    },
  ],
  [
    'preview-tiles',
    '#editor',
    async (p) => {
      await editor(p);
      await press(p, 'Gift ideas');
      await press(p, 'Preview');
      await p.getByTestId('menu-preview').waitFor();
    },
  ],
  [
    'preview-phone',
    '#editor',
    async (p) => {
      await editor(p);
      await press(p, 'Preview');
      await p
        .getByRole('radio', { name: 'Mobile' })
        .or(p.getByRole('button', { name: 'Mobile' }))
        .click();
      await p.getByTestId('menu-preview').getByRole('button', { name: 'Weekend barbecue' }).click();
    },
  ],
  [
    'versions',
    '#editor',
    async (p) => {
      await editor(p);
      await press(p, 'Versions');
    },
  ],
];
const picked = async (p, type, option) => {
  await p.getByRole('button', { name: 'Add pages' }).click();
  await p.getByRole('radio', { name: type, exact: true }).click();
  await p.getByRole('dialog').getByRole('combobox').click();
  await p.getByRole('option', { name: option }).click();
};
shots.push(
  [
    'archive-pages',
    '#list',
    async (p) => {
      await p.getByRole('button', { name: 'Actions for Meat specialists' }).click();
      await p.getByRole('menuitem', { name: 'Archive' }).click();
      await p.getByRole('dialog').getByText('Meat and poultry').waitFor();
    },
  ],
  [
    'make-default',
    '#list',
    async (p) => {
      await p.getByRole('button', { name: 'Actions for Meat specialists' }).click();
      await p.getByRole('menuitem', { name: 'Make default' }).click();
    },
  ],
  ['settings', '#settings', (p) => p.getByRole('switch').waitFor()],
  ['settings-readonly', '#settings-readonly', (p) => p.getByRole('switch').waitFor()],
  [
    'settings-error',
    '#settings-off',
    async (p) => {
      await p.getByRole('switch').click();
      await press(p, 'Save changes');
    },
  ],
  [
    'settings-confirm',
    '#settings',
    async (p) => {
      await p.getByRole('switch').click();
      await press(p, 'Save changes');
      await p.getByRole('dialog').waitFor();
    },
  ],
  ['shown-on', '#shown-on', (p) => p.getByText('Ramadan 2027').waitFor()],
  ['shown-on-default', '#shown-on-default', (p) => p.getByText(/Nothing added/).waitFor()],
  [
    'shown-on-moved',
    '#shown-on',
    async (p) => {
      await picked(p, 'Page', /^Sellers/);
      await press(p, 'Done');
      await press(p, 'Add 1 page');
      await p.getByText('Has Sellers and help now').waitFor();
      await p.getByRole('switch').last().click();
    },
  ],
  [
    'shown-on-confirm',
    '#shown-on',
    async (p) => {
      await picked(p, 'Page', /^Sellers/);
      await press(p, 'Done');
      await press(p, 'Add 1 page');
      await press(p, 'Save changes');
      await p.getByText('Sellers (now: Sellers and help)').waitFor();
    },
  ],
  ['add-pages-group', '#shown-on', (p) => p.getByRole('button', { name: 'Add pages' }).click()],
  ['add-pages-store', '#shown-on', (p) => picked(p, 'Store', 'Harvest Lane')],
  ['page-menu', '#page', (p) => p.getByText('Meat specialists').waitFor()],
  [
    'page-menu-change',
    '#page',
    async (p) => {
      await p.getByRole('button', { name: 'Change the mega menu of this page' }).click();
      await p.getByRole('dialog').waitFor();
    },
  ],
);
const dialogs =
  /^(new|archive|make-default|settings-confirm|shown-on-confirm|page-menu-change|add|edit-tile|banner|preview|versions)/;
const only = process.argv[3]?.split(',');
const jobs = ['light', 'dark'].flatMap((scheme) =>
  [1280, 375].flatMap((width) =>
    shots
      .filter(([name]) => only === undefined || only.includes(name))
      .map((shot) => ({ scheme, width, shot })),
  ),
);
async function take({ scheme, width, shot: [name, hash, ready] }) {
  const ctx = await browser.newContext({
    viewport: { width, height: 900 },
    colorScheme: scheme,
    deviceScaleFactor: 1,
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  // A picture of the library, as the relay would answer it.
  await page.route('**/api/storefront/slide-images/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#a65"/><circle cx="8" cy="5" r="3" fill="#eb7"/></svg>',
    }),
  );
  await page.goto(`http://localhost:${port}/${hash}`);
  await page.evaluate((s) => document.documentElement.setAttribute('data-theme', s), scheme);
  try {
    await ready(page);
  } catch (error) {
    console.log(name, width, scheme, 'FAILED', String(error).split('\n')[0]);
  }
  await page.waitForTimeout(250);
  const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  if (over) console.log(name, width, scheme, 'overflows sideways');
  await page.screenshot({
    path: join(out, `${name}-${width}-${scheme}.jpg`),
    type: 'jpeg',
    quality: 72,
    fullPage: !dialogs.test(name),
  });
  await ctx.close();
}
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let job = jobs.shift(); job !== undefined; job = jobs.shift()) await take(job);
  }),
);
await browser.close();
server.close();
