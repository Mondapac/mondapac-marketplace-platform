// Brand pictures on the buyer site (brands v2 phase 2), screenshots (not part of CI). Run from
// `apps/web`: VITE_PATH=<vite folder> [CHROME=<chrome binary>] node test/brand-pictures-shots/run.mjs <out-dir>
// The logo and header are drawn here as SVG and served on the brand picture paths.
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
const logo =
  '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><circle cx="128" cy="100" r="70" fill="#1f7a4d"/>' +
  '<text x="128" y="215" text-anchor="middle" font-family="sans-serif" font-size="40" fill="#1f7a4d">Brand</text></svg>';
const header =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="400"><defs><linearGradient id="g">' +
  '<stop offset="0" stop-color="#c58b3c"/><stop offset="1" stop-color="#6b3f1d"/></linearGradient></defs>' +
  '<rect width="1600" height="400" fill="url(#g)"/>' +
  // Marks at the left, centre and right, to see which part a focus point keeps.
  [100, 800, 1500]
    .map(
      (x, n) =>
        `<circle cx="${x}" cy="200" r="70" fill="#fff"/><text x="${x}" y="225" ` +
        `text-anchor="middle" font-family="sans-serif" font-size="70">${'LCR'[n]}</text>`,
    )
    .join('') +
  '</svg>';
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p.startsWith('/catalog/brand-images/')) {
    res
      .writeHead(200, { 'content-type': 'image/svg+xml' })
      .end(p.includes('/l256') ? logo : header);
    return;
  }
  const f = join(dist, p === '/' || !extname(p) ? 'index.html' : p);
  if (!existsSync(f)) return res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
}).listen(0);
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME } : {},
);
const scenarios = process.env.SCENARIOS?.split(',') ?? [
  'page',
  'plain',
  'az',
  'focus-left',
  'focus-centre',
  'focus-right',
  'fa',
  'fallback',
];
for (const scenario of scenarios) {
  for (const width of [1280, 390]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?s=${scenario}`);
    await page.waitForSelector('h1');
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(out, `brand-${scenario}-${width}.png`), fullPage: true });
    await ctx.close();
  }
}
await browser.close();
server.close();
