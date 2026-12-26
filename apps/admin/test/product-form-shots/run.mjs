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
const requireFrom = createRequire(import.meta.url);
const { chromium } = process.env.PLAYWRIGHT_PATH
  ? requireFrom(process.env.PLAYWRIGHT_PATH)
  : requireFrom('playwright');
const browser = await chromium.launch();
// name, scenario, what to wait for, optional action, element to shoot (null: the full page)
const views = [
  ['admin-add-empty-page', 'new', 'Add product', null, null],
  ['admin-add-filled-page', 'new', 'Add product', 'fill', null],
  ['admin-add-type-error-page', 'new', 'Add product', 'type-error', null],
  ['admin-add-empty', 'add', 'Add product', null, null],
  ['admin-edit-published-revision', 'published', 'Sella basmati rice', null, null],
  ['admin-edit-inactive', 'inactive', 'This product is inactive', null, null],
  ['admin-edit-turn-off-dialog', 'dialog', 'Sella basmati rice', 'turn-off', null],
  ['admin-edit-variant-details', 'variants', 'Tick the combinations you sell', null, null],
  ['admin-edit-simple-net-quantity', 'simple', 'Net quantity', null, null],
  ['admin-edit-sellers-selling-it', 'sellers', 'Sellers selling it', null, 'sellers'],
  ['admin-edit-food-facts', 'food', 'Food facts', null, 'food'],
  ['admin-tax-category', 'tax-category', 'Sella basmati rice', null, 'tax'],
  ['admin-tax-differs', 'tax-differs', 'Sella basmati rice', null, 'tax'],
  ['admin-tax-error', 'tax-error', 'Sella basmati rice', 'tax-error', 'tax'],
  ['admin-tax-long', 'tax-long', 'Sella basmati rice', null, 'tax'],
  ['admin-tax-choose', 'tax-choose', 'Sella basmati rice', null, 'tax'],
  ['admin-tax-published', 'tax-published', 'Sella basmati rice', null, 'tax'],
];
const only = process.env.ONLY;
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 768, 375]) {
    for (const [name, scenario, waitFor, action, shoot] of views) {
      if (only && !name.startsWith(only)) continue;
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 2,
      });
      const page = await ctx.newPage();
      await page.route('**/images/*/thumb', (route) =>
        route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#b9a27c"/></svg>',
        }),
      );
      await page.goto(`http://localhost:${port}/?s=${scenario}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByText(waitFor, { exact: false }).first().waitFor();
      if (action === 'turn-off') {
        await page.getByRole('switch', { name: 'Active' }).click();
        await page.getByText('Turn off Sella basmati rice?').waitFor();
      }
      if (action === 'type-error') {
        await page.getByLabel('Title').fill('Sella basmati rice 5 kg');
        await page.getByRole('button', { name: 'Save draft' }).click();
        await page.getByText('Choose a product type.').first().waitFor();
      }
      if (action === 'tax-error') {
        await page.getByLabel('Why is the tax category different?').fill('Too short');
        await page.getByRole('combobox', { name: 'Tax category' }).focus();
        await page.getByText('Add a reason of 10 to 500 characters.').waitFor();
      }
      if (action === 'fill') {
        await page.getByLabel('Product type').selectOption('grocery');
        await page.getByLabel('Title').fill('Sella basmati rice 5 kg');
        await page
          .getByLabel('Description')
          .first()
          .fill(
            'Tilda Sella basmati is an extra-long grain rice, parboiled and aged for two years.',
          );
        await page.getByRole('combobox', { name: 'Add a category' }).click();
        await page.getByRole('option', { name: /Basmati rice/ }).click();
        // The multiple choice stays open (a sheet on a phone): close it.
        await page.keyboard.press('Escape');
        await page.getByLabel('Tax category').selectOption('gst-free-food');
        await page.getByLabel('Title').click();
        await page.getByText('Unsaved product').first().waitFor();
      }
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      const file = join(out, `${name}-${width}-${scheme}.png`);
      if (shoot === 'food') {
        await page
          .getByRole('heading', { name: 'Food facts' })
          .locator('..')
          .screenshot({ path: file });
      } else if (shoot === 'tax') {
        await page
          .getByLabel('Tax category')
          .locator('xpath=ancestor::section[1]')
          .screenshot({ path: file });
      } else if (shoot === 'sellers') {
        await page
          .getByRole('heading', { name: 'Sellers selling it' })
          .locator('..')
          .screenshot({ path: file });
      } else if (action === 'turn-off') {
        await page.screenshot({ path: file });
      } else {
        await page.screenshot({ path: file, fullPage: true });
      }
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
