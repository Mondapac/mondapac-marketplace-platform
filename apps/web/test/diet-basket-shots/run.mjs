import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// Assistant stage 5 diet basket card screenshots (not part of CI):
//   VITE_PATH=<vite folder> PLAYWRIGHT_PATH=<playwright> node run.mjs <out>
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
const browser = await chromium.launch();
for (const profile of ['used', 'none', 'guest']) {
  for (const dir of ['ltr', 'rtl']) {
    for (const width of [1280, 375]) {
      if (profile !== 'used' && (dir === 'rtl' || width === 1280)) continue;
      const ctx = await browser.newContext({ viewport: { width, height: 700 } });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/?p=${profile}&dir=${dir}`);
      await page.waitForSelector('.ascb-diet');
      await page.waitForTimeout(400);
      await page.screenshot({
        path: join(out, `diet-${profile}-${dir}-${width}.jpg`),
        type: 'jpeg',
        quality: 80,
        fullPage: true,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
