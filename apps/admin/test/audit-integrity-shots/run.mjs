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
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const checked = '01990000-0000-7000-8000-000000000002';
const shots = [
  ['good', ''],
  ['asked', '?scene=asked'],
  ['bad', '?scene=bad'],
  ['never', '?scene=never'],
  ['check', `?check=${checked}`],
  ['small', '?scene=small'],
  ['sealer', '?scene=sealer'],
  ['dead', '?scene=dead'],
  ['unfinished', '?scene=unfinished'],
  ['error', '?scene=error'],
  ['filter', ''],
  ['export', ''],
  ['rtl', '?scene=bad&dir=rtl'],
];
const IN_DARK = ['good', 'bad', 'check'];
await Promise.all(
  ['light', 'dark'].flatMap((scheme) => [1280, 375].map((width) => take(scheme, width))),
);

async function take(scheme, width) {
  for (const [name, query] of shots) {
    if (scheme === 'dark' && !IN_DARK.includes(name)) continue;
    const ctx = await browser.newContext({
      viewport: { width, height: 1000 },
      colorScheme: scheme,
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (error) => console.log(name, 'error:', error.message));
    await page.goto(`http://localhost:${port}/${query}`);
    await page.evaluate(
      (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
      scheme,
    );
    await page
      .getByText(name === 'never' ? 'No full check yet' : 'Sara Ahmadi')
      .first()
      .waitFor({ state: 'attached' });
    if (name === 'filter') {
      await page.getByRole('button', { name: /^Filter/ }).click();
      await page.getByRole('button', { name: 'Apply' }).waitFor();
      await page.getByRole('button', { name: 'Add condition' }).click();
      await page.getByLabel('Field').nth(1).selectOption({ label: 'Finding' });
    }
    if (name === 'export') {
      await page
        .getByRole('checkbox', { name: /Select all/ })
        .first()
        .check({ force: true });
      await page.getByRole('button', { name: /Bulk action/ }).click();
      await page.getByRole('menuitem', { name: 'Export' }).click();
      await page.getByRole('radio', { name: /XLSX/ }).waitFor();
    }
    if (name === 'check') await page.getByText('Open the alert').first().waitFor();
    await page.waitForTimeout(250);
    const over = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    );
    if (over) console.log(name, width, scheme, 'horizontal overflow');
    await page.screenshot({
      path: join(out, `${name}-${width}-${scheme}.jpg`),
      type: 'jpeg',
      quality: 70,
      fullPage: !['check', 'filter', 'export'].includes(name),
    });
    await ctx.close();
  }
}
await browser.close();
server.close();
