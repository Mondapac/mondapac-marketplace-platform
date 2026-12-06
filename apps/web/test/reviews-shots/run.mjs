// Screenshots of reviews v2 phase 3 (quick tags, buyer Report), for review; not part of CI.
// VITE_PATH=<vite package folder> [CHROME_PATH=...] node test/reviews-shots/run.mjs [outDir]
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
const shots = [
  ['page', 'page', async () => undefined],
  [
    'report',
    'page',
    async (page) => {
      await page.getByRole('button', { name: 'Report' }).first().click();
      await page.getByRole('radio', { name: 'I think it is fake' }).check();
    },
  ],
  [
    'report-done',
    'page',
    async (page) => {
      await page.getByRole('button', { name: 'Report' }).first().click();
      await page.getByRole('radio', { name: 'I think it is fake' }).check();
      await page.getByRole('button', { name: 'Send report' }).click();
      await page.waitForTimeout(500);
    },
  ],
  [
    'report-error',
    'page-error',
    async (page) => {
      await page.getByRole('button', { name: 'Report' }).first().click();
      await page.getByRole('button', { name: 'Send report' }).click();
      await page.getByRole('radio', { name: 'It is abusive or offensive' }).check();
      await page.getByRole('button', { name: 'Send report' }).click();
      await page.waitForTimeout(500);
    },
  ],
  [
    'form',
    'form',
    async (page) => {
      await page.getByRole('radio', { name: '5 stars' }).click({ force: true });
      await page.getByRole('checkbox', { name: 'Fresh', exact: true }).check({ force: true });
      await page.getByRole('checkbox', { name: 'Arrived cold' }).check({ force: true });
      await page.getByRole('checkbox', { name: 'Would buy again' }).check({ force: true });
    },
  ],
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
      await page.goto(`http://127.0.0.1:${port}/?v=${v}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.locator('main').waitFor();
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
