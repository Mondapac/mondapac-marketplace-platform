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
  {
    stdio: 'inherit',
    env: process.env,
  },
);
const requireFrom = createRequire(import.meta.url);
const sharp = requireFrom(process.env.SHARP_PATH ?? 'sharp');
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
const { chromium } = requireFrom(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME } : {},
);
for (const scenario of ['default', 'custom', 'fonts-en', 'fonts-fa', 'fonts-ar']) {
  for (const width of [1280, 390]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 700 },
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?s=${scenario}`);
    await page.waitForSelector('header');
    await page.waitForTimeout(500);
    const png = await page.screenshot({ fullPage: true });
    if (scenario.startsWith('fonts-')) {
      await sharp(png)
        .webp({ quality: 82 })
        .toFile(join(out, `appearance-${scenario}-${width}.webp`));
    } else {
      await sharp(png)
        .png({ compressionLevel: 9, effort: 10 })
        .toFile(join(out, `appearance-${scenario}-${width}.png`));
    }
    await ctx.close();
  }
}
await browser.close();
server.close();
