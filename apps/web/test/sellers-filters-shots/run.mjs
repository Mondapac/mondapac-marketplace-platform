// All stores filters (sellers filters phases 2 to 4), screenshots (not part of CI). Run from `apps/web`:
// VITE_PATH=<vite folder> [PLAYWRIGHT_PATH=<playwright>] [CHROME=<chrome binary>] node test/sellers-filters-shots/run.mjs <out-dir>
// The storefront has no dark theme, so there is one colour scheme.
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
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
};
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const f = join(dist, p === '/' || !extname(p) ? 'index.html' : p);
  if (!existsSync(f)) return res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
}).listen(0);
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME } : {},
);
for (const [scenario, open] of [
  ['many', false],
  ['many', true],
  ['one', true],
  ['none', false],
  ['member', false],
  ['member', true],
  ['search', false],
  ['nofound', false],
  ['follow', false],
  ['guest', false],
]) {
  for (const width of [1280, 375]) {
    const ctx = await browser.newContext({
      viewport: { width, height: width === 375 ? 800 : 900 },
    });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?s=${scenario}`);
    await page.waitForSelector('h2');
    if (open) {
      await page.click('button.chip.all');
      await page.waitForTimeout(500);
    }
    await page.waitForTimeout(300);
    await page.screenshot({
      path: join(out, `${scenario}${open ? '-drawer' : ''}-${width}.png`),
      fullPage: !open,
    });
    if (open && scenario === 'many') {
      await page.locator('.fb').evaluate((el) => el.scrollTo(0, 99999));
      await page.waitForTimeout(200);
      await page.screenshot({ path: join(out, `many-drawer-end-${width}.png`) });
    }
    await ctx.close();
  }
}
await browser.close();
server.close();
