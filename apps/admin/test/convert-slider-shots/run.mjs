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
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const rows = (p) => p.getByRole('region', { name: 'Main' }).waitFor();
const menu = async (p) => {
  await rows(p);
  await p.getByRole('button', { name: /^More/ }).nth(1).click();
  await p.getByRole('menuitem', { name: 'Convert to slider' }).waitFor();
};
const shots = [
  ['menu', menu],
  [
    'dialog',
    async (p) => {
      await menu(p);
      await p.getByRole('menuitem', { name: 'Convert to slider' }).click();
      await p.getByText(/A draft Cards slider takes this place/).waitFor();
    },
  ],
  [
    'full',
    async (p) => {
      await menu(p);
      await p.getByRole('menuitem', { name: 'Convert to slider' }).click();
      await p.getByText(/already holds 6 sliders/).waitFor();
    },
    '?mode=full',
  ],
  [
    'failed',
    async (p) => {
      await menu(p);
      await p.getByRole('menuitem', { name: 'Convert to slider' }).click();
      await p.getByRole('button', { name: 'Convert' }).click();
      await p.getByText(/could not be made/).waitFor();
    },
    '?mode=fail',
  ],
  [
    'after-stay',
    async (p) => {
      await menu(p);
      await p.getByRole('menuitem', { name: 'Convert to slider' }).click();
      await p.getByRole('button', { name: 'Convert' }).click();
      await p.getByRole('button', { name: 'Stay on this page' }).click();
      await p.getByText(/Eid table: Tiles/).waitFor();
    },
  ],
  [
    'lost-link',
    async (p) => {
      await menu(p);
      await p.getByRole('menuitem', { name: 'Convert to slider' }).click();
      await p.getByRole('button', { name: 'Convert' }).click();
      await p.getByText(/1 card opens nothing/).waitFor();
    },
  ],
];
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 375]) {
    for (const [name, ready, query = ''] of shots) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/${query}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await ready(page);
      await page.waitForTimeout(250);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `${name}-${width}-${scheme}.png`),
        fullPage: false,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
