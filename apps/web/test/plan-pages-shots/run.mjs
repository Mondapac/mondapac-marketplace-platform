// Plan pages (membership build PR 1.5), screenshots (not part of CI). Run from `apps/web`:
// VITE_PATH=<vite folder> PLAYWRIGHT_PATH=<playwright folder> CHROME=<chrome binary> node test/plan-pages-shots/run.mjs <out-dir>
// ONLY=member,out draws only those scenarios. Writes one .jpg for each scenario, direction and width (390, 1180) into <out-dir>.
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
const pub = join(here, '../../public');
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.jpg': 'image/jpeg',
};
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const f = p.startsWith('/placeholders/')
    ? join(pub, p)
    : join(dist, p === '/' || !extname(p) ? 'index.html' : p);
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
for (const [scenario, dir] of [
  ['seller', 'ltr'],
  ['seller', 'rtl'],
  ['seller', 'ar'],
  ['buyer', 'ltr'],
  ['buyer', 'rtl'],
  ['calculator', 'ltr'],
  ['calculator', 'rtl'],
  ['member', 'ltr'],
  ['member', 'rtl'],
  ['out', 'ltr'],
  ['out', 'rtl'],
  ['unknown', 'ltr'],
].filter(([scenario]) => !process.env.ONLY || process.env.ONLY.split(',').includes(scenario))) {
  for (const width of [1180, 390]) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 } });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?s=${scenario}&dir=${dir}`);
    await page.waitForSelector('h1');
    await page.waitForTimeout(500);
    await page.screenshot({
      path: join(out, `${scenario}-${dir}-${width}.jpg`),
      fullPage: true,
      type: 'jpeg',
      quality: 70,
    });
    await ctx.close();
  }
}
await browser.close();
server.close();
