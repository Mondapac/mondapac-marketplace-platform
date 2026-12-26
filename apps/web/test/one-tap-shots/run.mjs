// See README.md.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const requireFrom = createRequire(import.meta.url);
const sharp = requireFrom(process.env.SHARP_PATH ?? 'sharp');
const { chromium } = requireFrom(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.argv[2];
if (!out || !process.env.VITE_PATH) throw new Error('give an out-dir and set VITE_PATH');
mkdirSync(out, { recursive: true });
const dist = mkdtempSync(join(tmpdir(), 'one-tap-shots-'));
execFileSync(
  'node',
  [
    join(process.env.VITE_PATH, 'bin/vite.js'),
    'build',
    '--logLevel',
    'error',
    '--config',
    join(here, 'vite.config.mjs'),
  ],
  { stdio: 'inherit', env: { ...process.env, SHOTS_DIST: dist } },
);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const file = join(dist, extname(path) ? path : 'index.html');
  if (!existsSync(file)) return void res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' })
    .end(readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const phone = [390, 844];
const desk = [1280, 800];
const shots = [
  ...['confirm', 'link', 'problem', 'checking', 'done', 'bar', 'settings'].flatMap((at) => [
    [at, phone],
    [at, desk],
  ]),
  ...['failed', 'expired', 'disabled', 'throttled', 'created'].map((at) => [at, phone]),
  ['bar', [320, 640]],
  ['confirm', phone, 'palette=D'],
  ['done', desk, 'palette=C'],
  ['confirm', phone, 'rtl'],
  ['link', desk, 'rtl'],
  ['confirm', phone, 'long'],
  // 1280 wide and a phone, both at 200%.
  ['confirm', [640, 400], 'long&zoom'],
  ['confirm', [195, 422], 'zoom'],
  ['bar', [195, 422], 'zoom'],
];
async function shoot([at, [width, height], query = '']) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: query.includes('zoom') ? 2 : 1.5,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/?at=${at}&${query}`);
  const ready = {
    bar: '.consent',
    settings: '.cookie-choice',
    checking: '.ot-note',
    done: '.ot-note',
  };
  await page.locator(ready[at] ?? '.pu-dialog').waitFor();
  if (at === 'done') await page.getByText("You're logged in.").first().waitFor();
  if (at === 'created') {
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByText('Your account is ready.').waitFor();
  }
  if (at === 'failed') {
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.getByRole('alert').waitFor();
  }
  const facts = await page.evaluate(() => {
    const { document, innerWidth } = globalThis;
    const scroll = document.querySelector('.pu-scroll');
    return {
      overflowX:
        document.documentElement.scrollWidth > innerWidth ||
        (scroll !== null && scroll.scrollWidth > scroll.clientWidth),
      scrollsY: scroll !== null && scroll.scrollHeight > scroll.clientHeight,
      focus: `${document.activeElement?.tagName} ${(document.activeElement?.textContent ?? '').slice(0, 30)}`,
    };
  });
  const name = `${at}${query === '' ? '' : `-${query.replaceAll(/[&=]/g, '-')}`}-${width}`;
  console.log(name, JSON.stringify(facts));
  await sharp(await page.screenshot())
    .webp({ quality: 80 })
    .toFile(join(out, `${name}.webp`));
  await context.close();
}
for (let n = 0; n < shots.length; n += 4) await Promise.all(shots.slice(n, n + 4).map(shoot));
await browser.close();
server.close();
