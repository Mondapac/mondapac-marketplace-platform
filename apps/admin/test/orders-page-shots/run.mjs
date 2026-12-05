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
  if (/^\/api\/catalog\/admin\/products\/.+\/(thumb|large)$/.test(p)) {
    // A round-cropped product photo on a transparent ground, as a real catalogue photo can be.
    res
      .writeHead(200, { 'content-type': 'image/svg+xml' })
      .end(
        '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><circle cx="40" cy="40" r="30" fill="#e8c9a0"/></svg>',
      );
    return;
  }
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
const { chromium } = createRequire(process.env.PW_PATH ?? import.meta.url)('playwright');
const browser = await chromium.launch();
// [step, view of the page, what to do after it has loaded]
const steps = [
  ['needs', 'needs', async () => {}],
  ['all', 'all', async () => {}],
  [
    'closed',
    'all',
    async (page) => {
      await page.getByRole('tab', { name: /^Closed/ }).click();
      await page.getByRole('radio', { name: /^Delivered/ }).waitFor();
    },
  ],
  [
    'saved',
    'needs',
    async (page) => {
      await page.getByRole('button', { name: /^Saved filters/ }).click();
      await page.getByRole('menuitemradio', { name: 'Brisbane pickups' }).waitFor();
    },
  ],
  [
    'filter',
    'needs',
    async (page) => {
      await page.getByRole('button', { name: /^Filter/ }).click();
      await page.getByRole('dialog', { name: 'Filter' }).waitFor();
    },
  ],
  [
    'bulk',
    'all',
    async (page) => {
      await page
        .getByRole('checkbox', { name: /^Select all (orders )?on this page/ })
        .locator('visible=true')
        .first()
        .click();
      await page.getByRole('button', { name: 'Bulk action' }).click();
      await page.getByRole('menuitem', { name: /^Export orders/ }).waitFor();
    },
  ],
];
for (const [step, view, act] of steps) {
  if (process.env.ONLY && process.env.ONLY !== step) continue;
  for (const scheme of ['light', 'dark']) {
    for (const width of [1280, 768, 375]) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/?view=${view}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByRole('table').or(page.getByText('MP-7K3D-9Q01').first()).first().waitFor();
      await act(page);
      await page.waitForTimeout(400);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(step, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `orders-${step}-${width}-${scheme}.png`),
        fullPage: false,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
