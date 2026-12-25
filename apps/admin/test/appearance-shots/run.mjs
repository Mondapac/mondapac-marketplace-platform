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
// Sample pictures: a wide logo and a square mark, with transparency.
const wide = await sharp(
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="80"><rect x="4" y="12" width="56" height="56" rx="16" fill="#0f766e"/><text x="76" y="56" font-size="40" font-weight="800" font-family="sans-serif" fill="#0f766e">Mondapac</text></svg>',
  ),
)
  .png()
  .toBuffer();
const square = await sharp(
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect x="8" y="8" width="112" height="112" rx="32" fill="#0f766e"/></svg>',
  ),
)
  .png()
  .toBuffer();
const dist = join(here, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p.startsWith('/api/storefront/admin/appearance/logo/images/')) {
    res.writeHead(200, { 'content-type': 'image/png' }).end(p.endsWith('/m64') ? square : wide);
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
  ['empty', 'empty', async () => undefined],
  ['filled', 'filled', async () => undefined],
  [
    'footer-error',
    'empty',
    async (page) => {
      await page.getByRole('switch', { name: 'Use a separate footer logo' }).click();
      await page.getByRole('button', { name: 'Save changes' }).click();
    },
  ],
  [
    'file-error',
    'empty',
    async (page) => page.locator('input[type=file]').first().setInputFiles(gif),
  ],
  [
    'colours-drawer-weak',
    'filled',
    async (page) => {
      await page.getByRole('button', { name: 'Duplicate Trusted Teal' }).click();
      await page.getByLabel('Primary', { exact: true }).fill('#f2a93b');
      await page.getByRole('button', { name: 'Use palette' }).click();
    },
  ],
  [
    'colours-drawer-ok',
    'filled',
    async (page) => {
      await page.getByRole('button', { name: 'Edit Ramadan Gold' }).click();
    },
  ],
  [
    'fonts-card',
    'filled',
    async (page) => {
      await page.getByLabel('English headings').selectOption('lora');
      await page.getByLabel('English body text').selectOption('inter');
      await page.getByLabel('Arabic pages').selectOption('cairo');
    },
    'Fonts',
  ],
  ['store-header-off', 'empty', async () => undefined, 'Store header'],
  ['store-header-on', 'filled', async () => undefined, 'Store header'],
  [
    'conflict',
    'filled',
    async (page) => {
      await page.getByLabel('Logo description').fill('Mondapac halal');
      await page.getByRole('button', { name: 'Save changes' }).click();
    },
  ],
];
for (const [name, scenario, act, card] of views) {
  for (const width of [1280, 390]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 900 },
      colorScheme: 'light',
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?s=${scenario}`);
    await page.getByRole('heading', { level: 1, name: 'Appearance' }).waitFor();
    await act(page);
    await page.waitForTimeout(600);
    if (card !== undefined) {
      // One card, as a WebP (small, no palette reduction).
      const section = page
        .getByRole('heading', { name: card, exact: true })
        .locator('xpath=ancestor::section[1]');
      const png = await section.screenshot();
      await sharp(png)
        .webp({ quality: 82 })
        .toFile(join(out, `appearance-${name}-${width}.webp`));
      await ctx.close();
      continue;
    }
    const png = await page.screenshot({ fullPage: true });
    await sharp(png)
      .png({ palette: true, quality: 70, effort: 8, colours: 256, dither: 0 })
      .toFile(join(out, `appearance-${name}-${width}.png`));
    await ctx.close();
  }
}
await browser.close();
server.close();
