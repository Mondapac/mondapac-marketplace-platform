import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.argv[2] ?? join(here, 'out');
mkdirSync(out, { recursive: true });
execFileSync(
  'node',
  [join(process.env.VITE_PATH, 'bin/vite.js'), 'build', '--config', join(here, 'vite.config.mjs')],
  { stdio: 'inherit' },
);
const dist = join(here, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const f = join(dist, p === '/' ? 'index.html' : p);
  if (!existsSync(f)) return res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
}).listen(0);
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH);
const browser = await chromium.launch();
for (const theme of ['light', 'dark']) {
  for (const [view, width] of [
    ['table', 1280],
    ['board', 1280],
    ['board', 1024],
    ['table', 375],
    ['board', 375],
  ]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      deviceScaleFactor: 2,
      colorScheme: theme,
    });
    await page.goto(`http://localhost:${port}/${view === 'board' ? '?view=board' : ''}`);
    await page.evaluate(
      (t) => globalThis.document.documentElement.setAttribute('data-theme', t),
      theme,
    );
    await page.waitForTimeout(800);
    const m = await page.evaluate(() => ({
      s: globalThis.document.documentElement.scrollWidth,
      c: globalThis.document.documentElement.clientWidth,
    }));
    console.log(view, width, theme, m);
    await page.screenshot({
      path: join(out, `orders-${view}-${width}-${theme}.png`),
      fullPage: true,
    });
    await page.close();
  }
}
await browser.close();
server.close();
