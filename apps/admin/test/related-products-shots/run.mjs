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
for (const [variant, width] of [
  ['list', 1280],
  ['list', 375],
  ['empty', 375],
  ['refused', 1280],
]) {
  for (const scheme of ['light', 'dark']) {
    const ctx = await browser.newContext({
      viewport: { width, height: width > 600 ? 640 : 900 },
      colorScheme: scheme,
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?v=${variant}`);
    await page.evaluate(
      (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
      scheme,
    );
    await page.getByRole('heading', { name: 'Related products' }).waitFor();
    await page.waitForTimeout(300);
    if (variant !== 'list') {
      await page.getByRole('combobox', { name: 'Add to Picked products' }).click();
      await page.getByRole('combobox', { name: 'Search products by name' }).fill('lab');
      await page.waitForTimeout(700);
    }
    if (variant === 'refused') {
      await page.getByRole('option', { name: /Labneh/ }).click();
      await page.getByRole('button', { name: 'Done' }).click();
      await page.waitForTimeout(400);
    }
    const over = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    );
    console.log(variant, width, scheme, 'overflow:', over);
    await page.screenshot({
      path: join(out, `related-${variant}-${width}-${scheme}.png`),
      fullPage: true,
    });
    await ctx.close();
  }
}
await browser.close();
server.close();
