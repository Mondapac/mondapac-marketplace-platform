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
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const f = join(dist, p === '/' ? 'index.html' : p);
  if (!existsSync(f)) {
    res.writeHead(404).end();
    return;
  }
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
}).listen(0);
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const shots = [
  ['tree-summary', 2, async () => {}],
  ['tree-summary-complete', 1, async () => {}],
  ['more-menu', 2, async (p) => p.getByRole('button', { name: /^More actions for/ }).click()],
  [
    'import-export-menu',
    2,
    async (p) => p.getByRole('button', { name: 'Import and export' }).click(),
  ],
  [
    'row-menu',
    2,
    async (p) => {
      await p.getByRole('button', { name: 'Actions for Rice', exact: true }).click();
    },
  ],
];
for (const width of [375, 1280]) {
  for (const scheme of ['light', 'dark']) {
    for (const [name, n, steps] of shots) {
      const ctx = await browser.newContext({
        viewport: { width, height: width === 375 ? 800 : 900 },
        colorScheme: scheme,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/?c=${n}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByRole('heading', { level: 1 }).waitFor();
      await page.getByRole('tree').waitFor();
      if (width === 1280) await page.getByRole('heading', { level: 2 }).waitFor();
      try {
        await steps(page);
      } catch (e) {
        console.log('skip', name, width, String(e).split('\n')[0]);
        await ctx.close();
        continue;
      }
      await page.waitForTimeout(250);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`) });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
