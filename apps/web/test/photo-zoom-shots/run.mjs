/* global document, window */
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
const photos = process.env.PHOTOS;
if (!photos) throw new Error('set PHOTOS to a folder with <name>-large.jpg and <name>-zoom.jpg');
execFileSync(
  'node',
  [join(vitePath, 'bin/vite.js'), 'build', '--config', join(here, 'vite.config.mjs')],
  { stdio: 'inherit', env: process.env },
);
const dist = join(here, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const m = /^\/photo\/([a-z]+)\/(large|zoom)$/.exec(p);
  if (m) {
    const f = join(photos, `${m[1]}-${m[2]}.jpg`);
    if (!existsSync(f)) return res.writeHead(404).end();
    return res.writeHead(200, { 'content-type': 'image/jpeg' }).end(readFileSync(f));
  }
  const f = join(dist, p === '/' || !extname(p) ? 'index.html' : p);
  if (!existsSync(f)) return res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const { chromium } = createRequire(process.env.PW_PATH ?? import.meta.url)('playwright');
// With the page's scrollbar: it takes room, which the dialog and the scroll lock have to allow for.
const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
const SHAPES = process.env.SHAPES ?? '';
const NAMES = process.env.NAMES ?? 'pasta,oil,flour';
// name: [width, height, query, zoomed]
const shots = {
  desktop: [1536, 860, 'photos=6'],
  one: [1536, 860, 'photos=1'],
  hard: [1280, 800, 'photos=8&hard=1'],
  rtl: [1280, 800, 'photos=6&dir=rtl'],
  zoomed: [1280, 800, 'photos=6', true],
  small: [1000, 700, 'photos=8&hard=1'],
  low: [1280, 560, 'photos=8&hard=1'],
  lowest: [1000, 450, 'photos=8&hard=1'],
  tablet: [768, 1024, 'photos=6'],
  phone: [390, 780, 'photos=8'],
  'phone-hard': [390, 780, 'photos=8&hard=1'],
  'phone-rtl': [390, 780, 'photos=3&dir=rtl'],
  'phone-one': [390, 780, 'photos=1'],
  'phone-zoomed': [390, 780, 'photos=4', true],
  side: [844, 390, 'photos=8&hard=1'],
  tiny: [320, 256, 'photos=3&hard=1'],
  // A long food warning: the button still shows, and the thumbnails give way before the warning.
  warn: [1280, 800, 'photos=8&warn=1'],
  'warn-hard': [1000, 700, 'photos=8&hard=1&warn=1'],
  'warn-650': [1366, 650, 'photos=8&hard=1&warn=1'],
  'warn-600': [1280, 600, 'photos=8&hard=1&warn=1'],
  'warn-low': [1100, 500, 'photos=8&hard=1&warn=1'],
  'warn-lowest': [1000, 450, 'photos=8&hard=1&warn=1'],
  'warn-phone': [390, 780, 'photos=8&hard=1&warn=1'],
  'warn-small-phone': [320, 568, 'photos=8&hard=1&warn=1'],
  'warn-side': [844, 390, 'photos=8&hard=1&warn=1'],
};
await Promise.all(
  Object.entries(shots).map(async ([name, [width, height, query, zoomed]]) => {
    if (process.env.ONLY && !process.env.ONLY.split(',').includes(name)) return;
    const ctx = await browser.newContext({ viewport: { width, height } });
    const page = await ctx.newPage();
    page.on('pageerror', (error) => console.log(name, 'page error:', error.message));
    await page.goto(`http://localhost:${port}/?${query}&names=${NAMES}&shapes=${SHAPES}`);
    await page.getByRole('button', { name: 'Enlarge photo' }).click();
    const photo = page.locator('.gzoom-photo img').last();
    await photo.evaluate((img) => img.decode());
    if (zoomed) {
      const box = await page.locator('.gzoom-photo').boundingBox();
      await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
    }
    if (query.includes('warn')) await page.locator('.gzoom-buy .fd-match').waitFor();
    await page.waitForTimeout(300);
    // What a picture does not say: nothing may stick out of the screen or be cut off.
    const report = await page.evaluate(() => {
      const box = (selector) => {
        const r = document.querySelector(selector)?.getBoundingClientRect();
        return r && r.width > 0 ? [r.left, r.top, r.right, r.bottom].map(Math.round) : null;
      };
      return {
        screen: [document.documentElement.clientWidth, window.innerHeight],
        focus: document.activeElement?.tagName,
        panel: box('.gzoom-panel'),
        close: box('.gzoom-close'),
        stage: box('.gzoom-stage'),
        photo: box('.gzoom-photo'),
        thumbs: box('.gzoom-ths'),
        buy: box('.gzoom-buy'),
        button: box('.gzoom-act .btn'),
      };
    });
    console.log(name, JSON.stringify(report));
    await page.screenshot({ path: join(out, `${name}.png`) });
    await ctx.close();
  }),
);
await browser.close();
server.close();
