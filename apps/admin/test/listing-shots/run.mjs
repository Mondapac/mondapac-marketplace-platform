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
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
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
const views = [
  ['default', 'default', async () => undefined],
  ['read-only', 'read-only', async () => undefined],
  ['load-more', 'load-more', async () => undefined],
  [
    'invalid',
    'default',
    async (page) => {
      await page.getByLabel('Maximum products on one page').fill('100');
      await page.getByRole('button', { name: 'Save changes' }).click();
    },
  ],
  [
    'conflict',
    'default',
    async (page) => {
      await page.getByLabel('Products per load').selectOption('36');
      await page.getByRole('button', { name: 'Save changes' }).click();
    },
  ],
];
for (const [name, scenario, act] of views) {
  for (const width of [1280, 390]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 900 },
      colorScheme: 'light',
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?s=${scenario}`);
    await page.getByRole('heading', { level: 1, name: 'Product listings' }).waitFor();
    await act(page);
    await page.waitForTimeout(600);
    const png = await page.screenshot({ fullPage: true });
    await sharp(png)
      .webp({ quality: 60 })
      .toFile(join(out, `listings-${name}-${width}.webp`));
    await ctx.close();
  }
}
await browser.close();
server.close();
