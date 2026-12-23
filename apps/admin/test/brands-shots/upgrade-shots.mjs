// Shots of brands upgrade PR 1.1 (not part of CI): the Brands list with logos and quick chips, the
// brand page's tabs and summary column, a save with a mistake, the phone header menu, the Merge
// dialog with the shared brand picker, and the Duplicates page. Build first with run.mjs (or
// `vite build --config vite.config.mjs`), then:
//   CHROME_PATH=<chrome binary, optional> node test/brands-shots/upgrade-shots.mjs <out-dir>
// The pictures are drawn as SVG by this server; the files are PNG (compress them before sharing).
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
const logo = (color, text) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><circle cx="128" cy="100" r="70" fill="${color}"/>` +
  `<text x="128" y="215" text-anchor="middle" font-family="sans-serif" font-size="40" fill="${color}">${text}</text></svg>`;
const header =
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="200"><defs><linearGradient id="g">' +
  '<stop offset="0" stop-color="#c58b3c"/><stop offset="1" stop-color="#6b3f1d"/></linearGradient></defs>' +
  '<rect width="800" height="200" fill="url(#g)"/></svg>';
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p.startsWith('/api/catalog/admin/brands/images/')) {
    const svg = p.endsWith('/h800')
      ? header
      : p.includes('000000000503')
        ? logo('#a3482a', 'Baraka')
        : logo('#1f7a4d', 'Al Noor');
    res.writeHead(200, { 'content-type': 'image/svg+xml' }).end(svg);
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
const shot = async (name, query, width, scheme, act = async () => {}, full = true) => {
  const ctx = await browser.newContext({
    viewport: { width, height: width < 640 ? 800 : 900 },
    colorScheme: scheme,
  });
  const page = await ctx.newPage();
  await page.goto(`http://localhost:${port}/${query}`);
  await page.evaluate(
    (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
    scheme,
  );
  await page.getByRole('heading', { level: 1 }).waitFor();
  await page.waitForTimeout(400);
  await act(page);
  await page.waitForTimeout(400);
  const over = await page.evaluate(
    () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
  );
  console.log(name, width, scheme, 'horizontal overflow:', over);
  await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: full });
  await ctx.close();
};
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 375]) {
    await shot('list', '', width, scheme, (page) =>
      page.getByText('Baraka Dates').first().waitFor(),
    );
    await shot('page-details', '?view=page', width, scheme);
    await shot('page-translations', '?view=page&pt=translations', width, scheme);
    await shot('page-logo', '?view=page&pt=logo', width, scheme);
    await shot('page-seo', '?view=page&pt=seo', width, scheme);
    await shot('page-spellings', '?view=page&pt=spellings', width, scheme);
    await shot('page-history', '?view=page&pt=history', width, scheme);
    await shot('proposal', '?view=page-draft', width, scheme);
    await shot('duplicates', '?view=duplicates', width, scheme, (page) =>
      page.getByText('Not the same').first().waitFor(),
    );
    await shot('unsaved', '?view=page&pt=translations', width, scheme, (page) =>
      page.getByLabel(/Short description/).fill('Family-run maker of dates and sweets.'),
    );
    await shot('mistake', '?view=page-new&pt=spellings', width, scheme, (page) =>
      page.getByRole('button', { name: 'Create brand' }).click(),
    );
    await shot(
      'merge',
      '?view=page',
      width,
      scheme,
      async (page) => {
        if (width < 640) {
          await page.getByRole('button', { name: /More actions for/ }).click();
          await page.getByRole('menuitem', { name: 'Merge into…' }).click();
        } else {
          await page.getByRole('button', { name: 'Merge into…' }).click();
        }
        await page.getByRole('dialog').waitFor();
        await page.getByRole('combobox', { name: 'Merge into' }).click();
      },
      false,
    );
    // From the Ready for the site list: the page goes to the tab row and the field gets the focus.
    await shot(
      'ready-tap',
      '?view=page-draft',
      width,
      scheme,
      async (page) => {
        await page.locator('#brand-ready button').first().click();
      },
      false,
    );
    // Unsaved changes: the header decisions wait and say why.
    await shot(
      'dirty-header',
      '?view=page',
      width,
      scheme,
      (page) => page.getByLabel('Name', { exact: true }).fill('Al Noor Foods Co'),
      false,
    );
    if (width < 640) {
      await shot(
        'page-menu',
        '?view=page',
        width,
        scheme,
        (page) => page.getByRole('button', { name: /More actions for/ }).click(),
        false,
      );
      await shot(
        'list-menu',
        '',
        width,
        scheme,
        (page) => page.getByRole('button', { name: 'More brand pages' }).click(),
        false,
      );
    }
  }
}
await browser.close();
server.close();
