// The slider module (slider PR 1.2), screenshots (not part of CI). Run from `apps/web`:
// VITE_PATH=<vite folder> PLAYWRIGHT_PATH=<playwright folder> CHROME=<chrome binary> node test/slider-shots/run.mjs <out-dir>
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
const only = process.env.SCENARIOS?.split(',');
const scenarios = [
  ...['over', 'beside', 'beside-end', 'only', 'plain', 'titles', 'counter', 'column', 'broken'].map(
    (s) => [s, 'ltr'],
  ),
  ['offer-over', 'ltr'],
  ['offer-beside', 'ltr'],
  ['over', 'rtl'],
  ['beside', 'rtl'],
  // Peek and Cards (PR 2.1).
  ...['peek', 'peek-column', 'cards', 'cards-portrait', 'cards-round', 'cards-column'].map((s) => [
    s,
    'ltr',
  ]),
  ['peek', 'rtl'],
  // The important point and the phone picture (PR 2.2).
  ...['focus-over', 'focus-beside', 'focus-phone', 'focus-cards'].map((s) => [s, 'ltr']),
  ['cards', 'rtl'],
].filter(([s]) => only === undefined || only.includes(s));
for (const [scenario, dir] of scenarios) {
  for (const width of [1280, 390]) {
    const ctx = await browser.newContext({
      viewport: { width, height: scenario.endsWith('column') ? 420 : 520 },
    });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?s=${scenario}&dir=${dir}`);
    await page.waitForSelector(
      scenario.startsWith('cards') || scenario === 'focus-cards'
        ? '.slrow-arrow'
        : '.sld-controls button',
      { state: 'attached' },
    );
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(out, `${scenario}-${dir}-${width}.png`) });
    await ctx.close();
  }
}
await browser.close();
server.close();
