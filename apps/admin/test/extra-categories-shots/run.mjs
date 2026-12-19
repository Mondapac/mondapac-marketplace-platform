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
const views = ['list', 'empty', 'add', 'limit', 'remove'];
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 768, 375]) {
    for (const name of views) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      const query = name === 'add' || name === 'remove' ? 'list' : name;
      await page.goto(`http://localhost:${port}/?view=${query}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByText('Extra categories').first().waitFor();
      if (name === 'add' || name === 'limit') {
        await page.getByRole('button', { name: 'Add categories' }).click();
        await page.getByRole('dialog').waitFor();
        await page.getByRole('combobox', { name: /Categories/ }).click();
        await page.getByRole('option', { name: 'Seafood', exact: true }).click();
        await page.getByRole('option', { name: 'Bakery › Cakes and pastries' }).click();
        await page.keyboard.press('Escape');
        await page
          .getByRole('dialog')
          .getByLabel(/^Reason/)
          .fill('Opening a fresh fish counter in January; council licence checked.');
        await page
          .getByRole('dialog')
          .getByLabel(/End date/)
          .fill('2027-06-30');
        if (name === 'limit') {
          await page.getByRole('button', { name: 'Add', exact: true }).click();
          await page.getByText(/at most 20 extra categories/).waitFor();
        }
      }
      if (name === 'remove') {
        await page.getByRole('button', { name: 'Remove' }).first().click();
        await page.getByRole('dialog', { name: 'Remove this extra category?' }).waitFor();
      }
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: true });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
