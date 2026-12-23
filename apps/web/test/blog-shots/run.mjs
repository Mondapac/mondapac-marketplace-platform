// The blog pages of the buyer site (blog upgrade PR 4.3), screenshots (not part of CI). Run from
// `apps/web`: VITE_PATH=<vite folder> [CHROME=<chrome binary>] node test/blog-shots/run.mjs <out-dir>
// Blog pictures are drawn here as SVG and served on the public blog picture paths.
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
const COLOURS = [
  ['#c58b3c', '#6b3f1d'],
  ['#2f7d6d', '#0e3f39'],
  ['#d9a441', '#8a4b12'],
  ['#9c4a3c', '#3e1d17'],
];
const picture = (id) => {
  const [a, b] = COLOURS[parseInt(id.slice(-2), 16) % COLOURS.length];
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><defs><linearGradient id="g" x2="1" y2="1">' +
    `<stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>` +
    '<rect width="1600" height="1000" fill="url(#g)"/><circle cx="1100" cy="420" r="260" fill="#fff" opacity=".18"/></svg>'
  );
};
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p.startsWith('/blog/public-images/')) {
    res.writeHead(200, { 'content-type': 'image/svg+xml' }).end(picture(p.split('/')[4] ?? '00'));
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
const shots = [
  ['index', ''],
  ['post', ''],
  ['event', ''],
  ['preview', ''],
  ['category', ''],
  ['tag', ''],
  ['empty', ''],
  ['events-empty', ''],
  ['index', 'rtl'],
  ['post', 'rtl'],
  ['from', ''],
  ['from', 'rtl'],
];
const only = process.env.SHOTS?.split(',');
for (const [scenario, dir] of shots) {
  if (only !== undefined && !only.includes(scenario)) continue;
  for (const width of scenario === 'preview' ? [1280, 375] : [1280, 390]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?s=${scenario}${dir ? `&dir=${dir}` : ''}`);
    await page.waitForSelector('h1');
    await page.waitForTimeout(500);
    const name = `${scenario}${dir ? `-${dir}` : ''}-${width}.jpg`;
    await page.screenshot({ path: join(out, name), fullPage: true, type: 'jpeg', quality: 80 });
    await ctx.close();
  }
}
await browser.close();
server.close();
