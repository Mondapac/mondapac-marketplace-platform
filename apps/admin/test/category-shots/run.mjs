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
// name, category number, steps to reach the state
const shots = [
  ['details-unsaved', 2, async (p) => p.getByLabel('Name (English)').fill('Long grain rice')],
  ['more-menu', 1, async (p) => p.getByRole('button', { name: 'More actions for Pantry' }).click()],
  ['hidden-parent', 5, async () => {}],
  [
    'leave-dialog',
    2,
    async (p) => {
      await p.getByLabel('Name (English)').fill('Long grain rice');
      await p.getByRole('tab', { name: 'Products' }).click();
      await p.getByRole('dialog').waitFor();
    },
  ],
  ['merged', 7, async () => {}],
];
const phase2 = [
  [
    'allergen-follows-parent',
    2,
    async (p) => {
      await p.getByRole('tab', { name: 'Product rules' }).click();
      await p.getByText('Follows Pantry').waitFor();
    },
  ],
  [
    'allergen-own-picker',
    2,
    async (p) => {
      await p.getByRole('tab', { name: 'Product rules' }).click();
      await p.getByRole('button', { name: 'Set for this category' }).click();
      await p.getByRole('button', { name: 'Add to "May contain"' }).click();
      await p.getByLabel('Tree nuts (all 9)').check();
      await p.getByLabel('Fish', { exact: true }).check();
    },
  ],
  [
    'allergen-own-saved-rows',
    2,
    async (p) => {
      await p.getByRole('tab', { name: 'Product rules' }).click();
      await p.getByRole('button', { name: 'Set for this category' }).click();
      await p.getByRole('button', { name: 'Add to "May contain"' }).click();
      await p.getByLabel('Tree nuts (all 9)').check();
      await p.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
    },
  ],
  [
    'products-tab',
    2,
    async (p) => {
      await p.getByRole('tab', { name: 'Products' }).click();
      await p.getByRole('link', { name: 'View products' }).waitFor();
    },
  ],
];
const set = process.argv[3] === 'phase2' ? phase2 : shots;
for (const width of set === phase2 ? [375, 1280] : [375, 768, 1280]) {
  for (const scheme of ['light', 'dark']) {
    for (const [name, n, steps] of set) {
      const ctx = await browser.newContext({
        viewport: { width, height: width === 375 ? 800 : 900 },
        colorScheme: scheme,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/?n=${n}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByRole('heading', { level: 1 }).waitFor();
      await steps(page);
      await page.waitForTimeout(150);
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
