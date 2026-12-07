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
const dist = process.env.SHOTS_DIST ?? join(here, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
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
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const port = server.address().port;
const requireFrom = createRequire(import.meta.url);
const { chromium } = requireFrom(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  args: ['--no-proxy-server'],
});
const save = (page) => page.getByRole('button', { name: 'Save changes' }).click();
const switchOn = async (page) => {
  await page.getByLabel('Seller assistant', { exact: true }).check();
};
const views = [
  ['default', 'off', 'Seller assistant', async () => undefined],
  ['on', 'on', 'Seller assistant', async () => undefined],
  [
    'switch-on-step-up',
    'stepup',
    'Seller assistant',
    async (page) => {
      await switchOn(page);
      await save(page);
      await page.getByRole('dialog').waitFor();
    },
  ],
  [
    'switch-off-reason',
    'on',
    'Seller assistant',
    async (page) => {
      await page.getByLabel('Seller assistant', { exact: true }).uncheck();
      await save(page);
    },
  ],
  [
    'error',
    'off',
    'Seller assistant',
    async (page) => {
      await page.getByLabel('Messages per member, per 10 minutes').fill('12');
      await save(page);
    },
  ],
  [
    'conflict',
    'conflict',
    'Seller assistant',
    async (page) => {
      await page.getByLabel('Messages per member, per 10 minutes').fill('12');
      await save(page);
    },
  ],
  ['read-only', 'read', 'Seller assistant', async () => undefined],
  ['ai-gateway', 'gateway', null, async () => undefined],
];
for (const scheme of ['light', 'dark']) {
  for (const [name, scenario, title, act] of views) {
    for (const width of [1280, 375]) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://127.0.0.1:${port}/?s=${scenario}`, { waitUntil: 'domcontentloaded' });
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      if (title) await page.getByRole('heading', { level: 1, name: title }).waitFor();
      else await page.getByRole('heading', { level: 1 }).waitFor();
      await act(page);
      await page.waitForTimeout(400);
      await page.screenshot({
        path: join(out, `seller-assistant-${name}-${width}-${scheme}.png`),
        fullPage: true,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
