// Shots of the brand page (brands v2 phase 2): a live brand with pictures, a proposal and a new
// brand, at 1280, 768 and 375 px in light and dark (not part of CI). Build first with run.mjs (or
// `vite build --config vite.config.mjs`). The pictures are drawn as SVG by this server.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.argv[2] ?? join(here, 'out');
mkdirSync(out, { recursive: true });
const dist = join(here, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const logo =
  '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="128"><circle cx="64" cy="64" r="48" fill="#1f7a4d"/>' +
  '<text x="124" y="78" font-family="sans-serif" font-size="34" fill="#1f7a4d">Al Noor</text></svg>';
const header =
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="200"><defs><linearGradient id="g">' +
  '<stop offset="0" stop-color="#c58b3c"/><stop offset="1" stop-color="#6b3f1d"/></linearGradient></defs>' +
  '<rect width="800" height="200" fill="url(#g)"/></svg>';
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p.startsWith('/api/catalog/admin/brands/images/')) {
    res
      .writeHead(200, { 'content-type': 'image/svg+xml' })
      .end(p.endsWith('/l256') ? logo : header);
    return;
  }
  const f = join(dist, p === '/' || !extname(p) ? 'index.html' : p);
  if (!existsSync(f)) return res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
}).listen(0);
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const views = [
  ['page', 'Other spellings'],
  ['page-readonly', 'Other spellings'],
  ['page-draft', 'Approve…'],
  ['page-new', 'Create brand'],
];
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 768, 375]) {
    for (const [view, ready] of views) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/?view=${view}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByText(ready).first().waitFor();
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(view, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({ path: join(out, `${view}-${width}-${scheme}.png`), fullPage: true });
      await ctx.close();
    }
  }
}
// States of the live brand page at 1280 px, light: unsaved changes, a spelling another brand
// holds, a refused upload and the Merge into… dialog.
const state = async (name, act) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`http://localhost:${port}/?view=page`);
  await page.getByText('Other spellings').first().waitFor();
  await act(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, `state-${name}.png`), fullPage: name !== 'merge' });
  console.log('state', name);
  await ctx.close();
};
await state('unsaved', async (page) => {
  await page.getByLabel('Name', { exact: true }).fill('Al Noor Foods Pty Ltd');
});
await state('alias-taken', async (page) => {
  await page.getByLabel('Add a spelling').fill('Baraka');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByText('already belongs to another brand').waitFor();
});
await state('upload-refused', async (page) => {
  await page
    .getByLabel('Replace…')
    .first()
    .setInputFiles({
      name: 'wide.png',
      mimeType: 'image/png',
      buffer: Buffer.from([137, 80, 78, 71]),
    });
  await page.getByText('too wide or too tall').waitFor();
});
await state('merge', async (page) => {
  await page.getByRole('button', { name: 'Merge into…' }).click();
  await page.getByRole('dialog').waitFor();
});
await browser.close();
server.close();
