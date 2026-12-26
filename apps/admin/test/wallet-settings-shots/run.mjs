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
const open = (name) => (page) => page.getByRole('button', { name }).click();
const STAFF = 'View the next change: Most credit an admin gives alone, each time';
const change = (typed) => async (page) => {
  await open('Change: Most credit an admin gives alone, each day')(page);
  await page.getByLabel(/^New amount/).fill(typed);
};
/** Each picture: its name, the case of main.tsx and what is opened first. */
const shots = [
  ['list', 'list'],
  ['read', 'read'],
  ['failed', 'failed'],
  ['zz', 'zz'],
  ['change', 'list', change('600')],
  [
    'change-errors',
    'list',
    async (page) => {
      await change('9999')(page);
      await page.getByRole('button', { name: 'Change now' }).click();
    },
  ],
  [
    'code',
    'list',
    async (page) => {
      await change('600')(page);
      await page.getByLabel(/^Reason/).fill('Agreed with finance today.');
      await page.getByRole('button', { name: 'Ask for approval' }).click();
      await page.getByText('Confirm it is you').waitFor();
    },
  ],
  ['pending', 'list', open(STAFF)],
  [
    'cancel',
    'list',
    async (page) => {
      await open(STAFF)(page);
      await page.getByRole('button', { name: 'Cancel this change' }).click();
    },
  ],
  [
    'history',
    'list',
    async (page) => {
      await open('View history of these numbers')(page);
      await page.getByText('More goodwill credit').first().waitFor();
    },
  ],
];
const wanted = process.argv[3]?.split(',');
for (const [name, variant, act] of shots) {
  if (wanted && !wanted.includes(name)) continue;
  for (const [width, scheme] of [
    [1280, 'light'],
    [390, 'light'],
    [1280, 'dark'],
  ]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 800 },
      colorScheme: scheme,
      reducedMotion: 'reduce',
    });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?v=${variant}`);
    await page.evaluate(
      (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
      scheme,
    );
    await page
      .getByText(variant === 'failed' ? 'could not be loaded' : 'Most credit one customer can hold')
      .waitFor();
    await act?.(page);
    await page.waitForTimeout(150);
    const over = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    );
    if (over) console.log('overflow:', name, width);
    await page.screenshot({
      path: join(out, `${name}-${width}-${scheme}.jpg`),
      type: 'jpeg',
      quality: 80,
      fullPage: act === undefined,
    });
    await ctx.close();
  }
}
await browser.close();
server.close();
