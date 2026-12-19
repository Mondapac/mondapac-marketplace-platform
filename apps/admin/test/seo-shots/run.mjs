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
const requireFrom = createRequire(import.meta.url);
const sharp = requireFrom(process.env.SHARP_PATH ?? 'sharp');
// Sample pictures: a share picture (1200 x 630) and a square icon.
const share = await sharp(
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#0f766e"/><text x="80" y="340" font-size="120" font-weight="800" font-family="sans-serif" fill="#ffffff">Mondapac</text></svg>',
  ),
)
  .png()
  .toBuffer();
const icon = await sharp(
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect x="4" y="4" width="88" height="88" rx="24" fill="#0f766e"/></svg>',
  ),
)
  .png()
  .toBuffer();
const dist = join(here, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p.startsWith('/api/storefront/admin/seo-images/')) {
    res.writeHead(200, { 'content-type': 'image/png' }).end(p.endsWith('/share') ? share : icon);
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
}).listen(0);
const port = server.address().port;
const { chromium } = requireFrom(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME } : {},
);
const gif = { name: 'a.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a') };
const views = [
  ['defaults', 'defaults', async () => undefined],
  ['filled', 'filled', async () => undefined],
  [
    'file-error',
    'defaults',
    async (page) => page.locator('input[type=file]').nth(1).setInputFiles(gif),
  ],
  [
    'drawer',
    'filled',
    async (page) => {
      await page
        .getByRole('row', { name: /Category page/ })
        .getByRole('button', { name: 'Edit' })
        .click();
    },
  ],
  [
    'launch',
    'filled',
    async (page) => {
      await page.getByRole('checkbox', { name: 'Let search engines list the site' }).click();
      await page.getByRole('dialog').getByRole('checkbox').first().check();
    },
  ],
  [
    'invalid',
    'filled',
    async (page) => {
      await page.getByLabel('Google Analytics 4 ID').fill('UA-12345-1');
      await page.getByLabel('Google Analytics 4 ID').press('Tab');
      await page.getByLabel('Contact phone').fill('0712345678');
      await page.getByLabel('Contact phone').press('Tab');
    },
  ],
  [
    'conflict',
    'filled',
    async (page) => {
      await page.getByLabel('Site name').fill('Mondapac AU');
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
    await page.getByRole('heading', { level: 1, name: 'SEO' }).waitFor();
    // A view that does not exist at a width (the page types table is a list on a phone) is skipped.
    try {
      await act(page);
    } catch (error) {
      console.log(`skipped ${name} at ${width}: ${String(error).split('\n')[0]}`);
      await ctx.close();
      continue;
    }
    await page.waitForTimeout(600);
    // A dialog view is the window only; the page behind it adds nothing.
    const png = await page.screenshot({ fullPage: name !== 'launch' });
    // WebP at full colour (no palette), small enough to send.
    await sharp(png)
      .webp({ quality: 72, effort: 6 })
      .toFile(join(out, `seo-${name}-${width}.webp`));
    await ctx.close();
  }
}
await browser.close();
server.close();
