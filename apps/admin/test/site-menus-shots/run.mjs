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
const editor = (p) => p.getByRole('heading', { name: 'Left menu' }).first().waitFor();
const browseEditor = (p) => p.getByText('Lamb cuts').first().waitFor();
const press = (p, name) => p.getByRole('button', { name, exact: true }).click();
const shots = [
  ['list', '#list', (p) => p.getByText('Browse menu').first().waitFor()],
  ['editor', '#editor', editor],
  ['editor-readonly', '#readonly', editor],
  [
    'editor-blog',
    '#editor',
    async (p) => {
      await editor(p);
      await p.getByRole('button', { name: /^Blog/ }).first().click();
    },
  ],
  [
    'add',
    '#editor',
    async (p) => {
      await editor(p);
      await press(p, 'Add items');
    },
  ],
  [
    'preview',
    '#editor',
    async (p) => {
      await editor(p);
      if ((p.viewportSize()?.width ?? 0) < 900) await press(p, 'Preview');
      const area = p.getByRole('region', { name: 'Preview' }).or(p.getByRole('dialog'));
      await area.getByRole('button', { name: 'Show more' }).first().click();
    },
  ],
  [
    'publish',
    '#editor',
    async (p) => {
      await editor(p);
      await press(p, 'Publish');
    },
  ],
  [
    'versions',
    '#editor',
    async (p) => {
      await editor(p);
      await press(p, 'Version history');
    },
  ],
  ['browse', '#browse', (p) => browseEditor(p)],
  ['browse-readonly', '#browse-readonly', (p) => browseEditor(p)],
  [
    'browse-category',
    '#browse',
    async (p) => {
      await browseEditor(p);
      await p.getByRole('button', { name: 'Lamb cuts', exact: true }).click();
    },
  ],
  [
    'browse-automatic',
    '#browse',
    async (p) => {
      await browseEditor(p);
      await p.getByRole('switch', { name: 'All top categories, kept up to date' }).click();
    },
  ],
  [
    'browse-add-categories',
    '#browse',
    async (p) => {
      await browseEditor(p);
      await press(p, 'Add categories');
      await p.getByRole('combobox', { name: 'Add to Categories' }).click();
      await p.getByRole('combobox', { name: 'Search categories by name' }).fill('a');
    },
  ],
  [
    'browse-preview',
    '#browse',
    async (p) => {
      await browseEditor(p);
      await press(p, 'Preview');
    },
  ],
  [
    'browse-publish',
    '#browse',
    async (p) => {
      await browseEditor(p);
      await press(p, 'Publish');
    },
  ],
];
const dialogs = /^(add|publish|versions|browse-(add|preview|publish))/;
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
