// Screenshots of reviews v2 phase 5b (to review, one form per order, nudges); not part of CI.
// VITE_PATH=<vite package folder> [CHROME_PATH=...] node test/to-review-shots/run.mjs [outDir]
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
const RICE = '0190a000-0000-7000-8000-0000000000e2';
const SO = '0190a000-0000-7000-8000-0000000000b1';
const q = (s) => encodeURIComponent(s);
const shots = [
  ['to-review-tab', `v=tab&path=/account/reviews`, async () => undefined],
  [
    'order-form-from-link',
    `v=form&path=/account/reviews&q=${q(`order=${SO}&product=${RICE}&stars=5`)}`,
    async (page) => {
      await page.getByRole('checkbox', { name: 'Fresh', exact: true }).check({ force: true });
      await page.getByRole('button', { name: 'Add a few words (optional)' }).click();
    },
  ],
  [
    'order-form-nothing-starred',
    `v=form&path=/account/reviews&q=${q(`order=${SO}`)}`,
    async (page) => {
      await page.getByRole('button', { name: 'Submit' }).click();
    },
  ],
  ['orders-pending', 'v=orders&path=/account/orders', async () => undefined],
  ['order-how-was-it', 'v=order&path=/account/orders/x', async () => undefined],
  ['reminder-banner', 'v=banner&path=/', async () => undefined],
];
for (const scheme of ['light']) {
  for (const [name, v, act] of shots) {
    for (const width of [1280, 375]) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://127.0.0.1:${port}/?${v}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.locator('main').waitFor();
      await page.waitForTimeout(600);
      await act(page);
      await page.evaluate(() => globalThis.document.fonts.ready);
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: true });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
