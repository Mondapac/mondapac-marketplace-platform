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
const missing = '01990000-0000-7000-8000-000000000404';
const shots = [
  ['list', ''],
  ['filter', ''],
  ['days', '?when=2026-12-01..2026-12-31'],
  ['selected', ''],
  ['menu', ''],
  ['export', ''],
  ['record', ''],
  ['gone', `?entry=${missing}`],
  ['rtl', '?dir=rtl'],
];
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 375]) {
    for (const [name, query] of shots) {
      if (scheme === 'dark' && !['list', 'record', 'export'].includes(name)) continue;
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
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
      await page.getByText('Tom Reed').first().waitFor({ state: 'attached' });
      if (name === 'filter' || name === 'days') {
        await page.getByRole('button', { name: /^Filter/ }).click();
        await page.getByRole('button', { name: 'Apply' }).waitFor();
      }
      if (name === 'filter') {
        // A searched choice opens over the panel, and choosing keeps the panel open.
        await page.getByRole('button', { name: 'Add condition' }).click();
        await page.getByLabel('Field').nth(1).selectOption({ label: 'Seller' });
        await page.getByRole('combobox', { name: 'Value' }).last().click();
        await page.getByRole('option', { name: /Green Valley/ }).click();
        await page.getByRole('button', { name: 'Apply' }).waitFor();
      }
      if (name === 'selected' || name === 'menu' || name === 'export')
        await page
          .getByRole('checkbox', { name: /Select all/ })
          .first()
          .check({ force: true });
      if (name === 'menu' || name === 'export')
        await page.getByRole('button', { name: /Bulk action/ }).click();
      if (name === 'export') {
        await page.getByRole('menuitem', { name: 'Export' }).click();
        await page.getByRole('radio', { name: /XLSX/ }).waitFor();
      }
      if (name === 'record') {
        await page
          .getByRole('button', { name: /store credit.*limit|limit.*store credit/i })
          .first()
          .click();
        await page.getByText('Technical details').waitFor();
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
