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
const open = async (p) => {
  await p.getByRole('button', { name: 'Publish', exact: true }).click();
  await p.getByRole('heading', { name: 'Publish Ramadan specials' }).waitFor();
  await p.getByText('Iftar favourites', { exact: true }).waitFor();
};
const shots = [
  [
    'more-menu',
    '#ok',
    async (p) => {
      await p.getByRole('button', { name: 'More' }).click();
      await p.getByRole('menuitem', { name: 'Save as layout' }).waitFor();
    },
  ],
  [
    'save-layout-dialog',
    '#ok',
    async (p) => {
      await p.getByRole('button', { name: 'More' }).click();
      await p.getByRole('menuitem', { name: 'Save as layout' }).click();
      await p.getByRole('dialog').waitFor();
      await p.getByRole('dialog').getByRole('textbox').fill('Brand look');
    },
  ],
  ['publish-showcases', '#ok', open],
  [
    'publish-showcase-refused',
    '#refused',
    async (p) => {
      await open(p);
      await p.getByRole('button', { name: 'Publish page and 2 showcases' }).click();
      await p.getByText(/Nothing was published/).waitFor();
    },
  ],
  [
    'publish-no-showcase-key',
    '#nokey',
    async (p) => {
      await open(p);
      await p.getByText(/You can’t publish showcases/).waitFor();
    },
  ],
  [
    'schedule-later',
    '#later',
    async (p) => {
      await open(p);
      await p.getByLabel('At a set time').check();
      await p.getByLabel('Publish on').fill('2026-12-25T09:00');
      await p.getByLabel('Go back to the current version later').check();
      await p.getByLabel('Go back on').fill('2026-12-28T09:00');
    },
  ],
  [
    'schedule-banner',
    '#waiting',
    async (p) => {
      await p.getByText(/Scheduled: draft v3 goes live/).waitFor();
    },
  ],
  [
    'schedule-waiting',
    '#waiting',
    async (p) => {
      await p.getByText(/Scheduled: draft v3 goes live/).waitFor();
      await open(p);
      await p.getByText('This page has a schedule').waitFor();
    },
  ],
];
const only = process.env.ONLY?.split(',');
for (const scheme of process.env.SCHEMES?.split(',') ?? ['light', 'dark']) {
  for (const width of process.env.WIDTHS?.split(',').map(Number) ?? [1280, 375]) {
    for (const [name, hash, ready] of shots) {
      if (only !== undefined && !only.includes(name)) continue;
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
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: true });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
