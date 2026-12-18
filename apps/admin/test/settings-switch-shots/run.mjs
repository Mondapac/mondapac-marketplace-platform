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
// page, then the switch to flip (accessible name) or null for the first switch
const pages = [
  ['assistant', 'Assistant switched on'],
  ['seller-assistant', 'Seller assistant'],
  ['promotions', 'Promotions'],
  ['promotions-off', null],
  ['delivery', null],
  ['social', null],
  ['reviews', null],
  ['account-deletion', null],
  ['order-acceptance', null],
  ['appearance', 'Use a separate footer logo'],
];
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 375]) {
    for (const [name, label] of pages) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/?p=${name}`);
      await page.evaluate(
        (theme) => document.documentElement.setAttribute('data-theme', theme),
        scheme,
      );
      await page.getByRole('switch').first().waitFor();
      await page.waitForTimeout(400);
      const shot = (step) =>
        page.screenshot({ path: join(out, `${name}-${step}-${width}-${scheme}.png`) });
      await shot('saved');
      const target = label
        ? page.getByRole('switch', { name: label })
        : page.getByRole('switch').first();
      await target.scrollIntoViewIfNeeded();
      await target.click();
      await page.getByRole('button', { name: 'Discard' }).waitFor();
      await page.waitForTimeout(300);
      await shot('changed');
      await page.getByRole('button', { name: 'Discard' }).click();
      await page.waitForTimeout(300);
      await shot('discarded');
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
