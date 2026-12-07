// Screenshots of reviews v2 phase 6 (photos on reviews), for review; not part of CI.
// VITE_PATH=<vite folder> SHARP_PATH=<sharp folder> [CHROME_PATH=...] node test/review-photos-shots/run.mjs [outDir]
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.argv[2] ?? join(here, 'out');
mkdirSync(out, { recursive: true });
const vitePath = process.env.VITE_PATH;
const sharpPath = process.env.SHARP_PATH;
if (!vitePath || !sharpPath) throw new Error('set VITE_PATH and SHARP_PATH');
const sharp = createRequire(import.meta.url)(sharpPath);
execFileSync(
  'node',
  [join(vitePath, 'bin/vite.js'), 'build', '--config', join(here, 'vite.config.mjs')],
  { stdio: 'inherit', env: process.env },
);
// Made-up "food photos": soft colour gradients, one per photo id, as the API would write them.
const colours = [
  ['#c0392b', '#f5b7b1'],
  ['#27ae60', '#d5f5e3'],
  ['#d68910', '#fdebd0'],
  ['#2471a3', '#d6eaf8'],
  ['#7d3c98', '#ebdef0'],
  ['#a04000', '#f6ddcc'],
  ['#117a65', '#d0ece7'],
];
async function jpeg(n, width, height) {
  const [a, b] = colours[n % colours.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#g)"/>
    <circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 4}" fill="#fff" opacity="0.5"/>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toBuffer();
}
const photos = new Map();
async function photoFor(id, size) {
  const key = `${id}/${size}`;
  if (!photos.has(key)) {
    const n = Number.parseInt(id.slice(-2), 10) || 0;
    const portrait = n % 2 === 0;
    const [w, h] = size === 'thumb' ? [320, 320] : portrait ? [960, 1280] : [1280, 960];
    photos.set(key, await jpeg(n, w, h));
  }
  return photos.get(key);
}
const picked = join(tmpdir(), 'review-photo-picked.jpg');
writeFileSync(picked, await jpeg(3, 3024, 4032));
const dist = join(here, 'dist');
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
};
const server = createServer(async (req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const m =
    /\/(?:reviews\/public-photos\/AU|api\/reviews\/me\/photos)\/([0-9a-f-]{36})\/(thumb|large)$/.exec(
      p,
    );
  if (m) {
    res.writeHead(200, { 'content-type': 'image/jpeg' }).end(await photoFor(m[1], m[2]));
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
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const shots = [
  ['page', 'page', async () => undefined],
  [
    'viewer',
    'page',
    async (page) => {
      await page.getByRole('button', { name: 'Open photo 2 of 7' }).click();
    },
  ],
  [
    'form',
    'form',
    async (page) => {
      await page.getByRole('radio', { name: '5 stars' }).click({ force: true });
      await page.locator('input[type="file"]').setInputFiles([picked, picked]);
      await page.getByRole('img', { name: 'New photo 2' }).waitFor();
    },
  ],
  [
    'edit',
    'edit',
    async (page) => {
      await page.getByRole('button', { name: 'Remove' }).nth(1).click();
    },
  ],
];
for (const [name, v, act] of shots) {
  for (const width of [1280, 375]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 900 },
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/?v=${v}`);
    await page.locator('main').waitFor();
    await act(page);
    await page.evaluate(() => globalThis.document.fonts.ready);
    await page.waitForTimeout(400);
    const over = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    );
    console.log(name, width, 'horizontal overflow:', over);
    await page.screenshot({ path: join(out, `${name}-${width}.png`), fullPage: name !== 'viewer' });
    await ctx.close();
  }
}
await browser.close();
server.close();
