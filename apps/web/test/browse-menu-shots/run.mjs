import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The Browse drawer with the admin's shortcuts and the left menu's links on phones (Menus PR 3.3),
// at 1280 and 390 px, published and default, and a category's second level at 320, 375,
// 450 and 1280 px. Not part of CI; run as test/site-logo-shots.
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
const usual = [
  [1280, 760],
  [390, 844],
];
// The second level, whose title is the category's name: from the narrowest phone to the
// desktop, where the text is larger.
const second = [
  [320, 640],
  [375, 700],
  [450, 700],
  [1280, 760],
];
for (const [scenario, sizes] of [
  ['published', usual],
  ['default', usual],
  ['category', second],
]) {
  for (const [width, height] of sizes) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?s=${scenario}`);
    await page.waitForSelector('.pwrap.open');
    if (scenario === 'category') await page.click('text=Dairy, eggs and fridge');
    await page.evaluate('document.fonts.ready.then(() => null)');
    await page.waitForTimeout(600);
    const png = await page.screenshot();
    await sharp(png)
      .webp({ quality: 80 })
      .toFile(join(out, `browse-${scenario}-${width}.webp`));
    await ctx.close();
  }
}
await browser.close();
server.close();
