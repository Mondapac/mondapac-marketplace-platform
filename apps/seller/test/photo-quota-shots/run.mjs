import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Photos section with the month's background removal (photo studio 2d): four scenarios at 1280
// and 375 px, light and dark. PHOTO is a JPEG served for every photo of the section.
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
const photo = process.env.PHOTO ? readFileSync(process.env.PHOTO) : null;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p.startsWith('/api/')) {
    if (photo === null) res.writeHead(404).end();
    else res.writeHead(200, { 'content-type': 'image/jpeg' }).end(photo);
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
const requireFrom = createRequire(import.meta.url);
const { chromium } = requireFrom(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch();
for (const scheme of ['light', 'dark']) {
  for (const scenario of (process.env.SCENARIOS ?? 'manual,warning,reached,requested,forced').split(
    ',',
  )) {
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
      await page.getByText('Background removal').first().waitFor();
      await page.waitForTimeout(400);
      await page.screenshot({
        path: join(out, `photo-quota-${scenario}-${width}-${scheme}.png`),
        fullPage: true,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
