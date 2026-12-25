// Screenshots of "Notifications on this device" in the buyer's Settings (PR 5.5), for review.
// VITE_PATH=<vite package folder> [CHROME_PATH=...] node test/phone-shots/run.mjs [outDir]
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
for (const [scenario, language] of [
  ['off', 'en'],
  ['off', 'fa'],
  ['on', 'en'],
  ['on', 'fa'],
  ['blocked', 'en'],
  ['iphone', 'en'],
  ['limit', 'en'],
]) {
  for (const width of [1280, 375]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 900 },
      deviceScaleFactor: 2,
    });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/?s=${scenario}&lang=${language}`);
    const card = page.locator('section[aria-labelledby="settings-phone"]');
    await card.waitFor();
    if (scenario === 'limit') {
      await card.getByRole('switch').click();
      await card.getByRole('alert').waitFor();
    }
    await page.evaluate(() => globalThis.document.fonts.ready);
    const over = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    );
    console.log(scenario, language, width, 'horizontal overflow:', over);
    await card.screenshot({ path: join(out, `phone-${scenario}-${language}-${width}.png`) });
    await ctx.close();
  }
}
await browser.close();
server.close();
