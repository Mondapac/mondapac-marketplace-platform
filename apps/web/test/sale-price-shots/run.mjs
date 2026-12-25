// Screenshots of the sale price (marketing PR 2.5) on cards, product page and guest cart; not CI.
// VITE_PATH=<vite package folder> [CHROME_PATH=...] node test/sale-price-shots/run.mjs [outDir] [view,view]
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
  if (!existsSync(f)) {
    res.writeHead(404).end();
    return;
  }
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
for (const view of [
  'cards',
  'product',
  'cart',
  'gift-spend-more',
  'gift-earned',
  'gift-given',
  'near-expiry',
]) {
  if (process.argv[3] !== undefined && !process.argv[3].split(',').includes(view)) continue;
  for (const [width, dir] of [
    [1280, 'ltr'],
    [375, 'ltr'],
    [375, 'rtl'],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    await page.goto(`http://127.0.0.1:${port}/?v=${view}&dir=${dir}`);
    await page.locator('main').waitFor();
    await page.evaluate(() => globalThis.document.fonts.ready);
    await page.waitForTimeout(400);
    const over = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    );
    console.log(view, width, dir, 'horizontal overflow:', over);
    await page.screenshot({ path: join(out, `${view}-${width}-${dir}.png`), fullPage: true });
    await page.close();
  }
}
await browser.close();
server.close();
