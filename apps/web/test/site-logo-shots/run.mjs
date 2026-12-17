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
const svg = (w, h, body) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`);
const pngOf = (w, h, body) =>
  sharp(svg(w, h, body))
    .png()
    .toBuffer();
const wide = await pngOf(
  400,
  80,
  '<rect x="4" y="12" width="56" height="56" rx="16" fill="#0f766e"/><text x="76" y="56" font-size="40" font-weight="800" font-family="sans-serif" fill="#0f766e">Mondapac</text>',
);
const square = await pngOf(
  128,
  128,
  '<rect x="8" y="8" width="112" height="112" rx="32" fill="#0f766e"/>',
);
// The API writes the newer formats too; the browser takes them ahead of the PNG.
const webpOf = async (input) => sharp(input).webp().toBuffer();
const avifOf = async (input) => sharp(input).avif().toBuffer();
const [wideWebp, wideAvif, squareWebp, squareAvif] = await Promise.all([
  webpOf(wide),
  avifOf(wide),
  webpOf(square),
  avifOf(square),
]);
const dist = join(here, 'dist');
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
};
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p.startsWith('/storefront/site-logo-images/')) {
    const name = p.split('/').pop();
    const [size, format] = name.split('.');
    const source = size.startsWith('m') ? square : wide;
    const mark = size.startsWith('m');
    const body =
      format === 'webp'
        ? mark
          ? squareWebp
          : wideWebp
        : format === 'avif'
          ? mark
            ? squareAvif
            : wideAvif
          : source;
    res.writeHead(200, { 'content-type': `image/${format ?? 'png'}` }).end(body);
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
for (const scenario of ['none', 'main', 'mark']) {
  for (const width of [1280, 390]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 700 },
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?s=${scenario}`);
    await page.waitForSelector('header');
    await page.waitForTimeout(600);
    const png = await page.screenshot({ fullPage: true });
    await sharp(png)
      .png({ palette: true, quality: 70, effort: 8, colours: 64 })
      .toFile(join(out, `storefront-logo-${scenario}-${width}.png`));
    await ctx.close();
  }
}
await browser.close();
server.close();
