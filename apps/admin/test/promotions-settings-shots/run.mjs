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
const open = (name) => (page) => page.getByRole('button', { name }).click();
const views = [
  ['whole', 'whole', async () => undefined],
  ['seller', 'seller', async () => undefined],
  [
    'unsaved',
    'whole',
    async (page) => {
      await page.getByRole('switch', { name: 'Free delivery' }).click();
      await page.getByLabel('Default amount').fill('0');
    },
  ],
  ['read', 'read', async () => undefined],
  ['limit-change', 'whole', open('Change: Most cashback, share of the order'), 'dialog'],
  [
    'limit-staff',
    'whole',
    open('View the next change: Coupons one admin can give in a month'),
    'dialog',
  ],
];
const wanted = process.argv[3]?.split(',');
for (const scheme of ['light', 'dark']) {
  for (const [name, scenario, act, only] of views) {
    if (wanted && !wanted.includes(name)) continue;
    for (const width of [1280, 375]) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/?s=${scenario}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByRole('heading', { level: 1, name: 'Promotion rules' }).waitFor();
      await page.getByRole('heading', { name: 'Free delivery', exact: true }).waitFor();
      await page.getByText('Most discount on one item').waitFor();
      await act(page);
      await page.waitForTimeout(400);
      await page.screenshot({
        path: join(out, `promotions-${name}-${width}-${scheme}.png`),
        fullPage: only === undefined,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
