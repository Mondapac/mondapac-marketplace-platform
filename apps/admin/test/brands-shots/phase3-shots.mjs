// Shots of brands v2 phase 3 (not part of CI): the Brands header with Unlinked names (n), the
// Unlinked names list, Duplicates with logos and seller counts, and a new brand made from a typed
// name, at 1280, 768 and 375 px in light and dark; then the Link dialog, the row menu and the
// Ignored view at 1280 px. Build first with run.mjs (or `vite build --config vite.config.mjs`).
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
  ['brands', '', 'Al Noor Foods'],
  ['unlinked', 'view=unlinked', 'Zaytoon Farm'],
  ['duplicates', 'view=duplicates', 'Possible duplicate'],
  ['new-from-name', 'view=page-new&from=1', 'Create brand'],
];
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 768, 375]) {
    for (const [name, query, ready] of views) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/?${query}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByText(ready).first().waitFor();
      await page.waitForTimeout(400);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: true });
      await ctx.close();
    }
  }
}
const state = async (name, act) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`http://localhost:${port}/?view=unlinked`);
  await page.getByText('Zaytoon Farm').first().waitFor();
  await act(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(out, `state-${name}.png`) });
  console.log('state', name);
  await ctx.close();
};
await state('link-dialog', async (page) => {
  await page.getByRole('button', { name: 'Link to Al Noor Foods' }).click();
  await page.getByRole('dialog').waitFor();
});
await state('row-menu', async (page) => {
  await page.getByRole('button', { name: 'Actions for Zaytoon Farm' }).first().click();
  await page.getByRole('menuitem', { name: 'Create brand…' }).waitFor();
});
await state('ignored', async (page) => {
  await page.getByRole('button', { name: 'Ignored' }).click();
  await page
    .getByText('Stop ignoring')
    .first()
    .waitFor({ state: 'attached' })
    .catch(() => {});
  await page.getByText('test', { exact: true }).first().waitFor();
});
await browser.close();
server.close();
