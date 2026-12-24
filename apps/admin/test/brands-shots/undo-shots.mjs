// Shots of brands upgrade PR 2.5 (not part of CI): the merge dialog with «What happens» (one brand,
// several on the Duplicates page), the toast with Undo, the merged brand's page
// and its Undo dialog, History with Undo, Archive with its two ways, and Restore with its refusal.
// Build first (`vite build --config vite.config.mjs`), then:
//   node test/brands-shots/undo-shots.mjs <out-dir>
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
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p.startsWith('/api/catalog/admin/brands/images/')) {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><circle cx="128" cy="128" r="90" fill="#1f7a4d"/></svg>';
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
const dialog = (page) => page.locator('dialog[open]');
const fromMenu = async (page, name) => {
  await page
    .getByRole('button', { name: /More actions for/ })
    .last()
    .click();
  await page.getByRole('menuitem', { name }).click();
};
const pick = async (page) => {
  await dialog(page).getByRole('combobox', { name: 'Brand to keep' }).click();
  await page.getByRole('option', { name: /Baraka Dates/ }).click();
  await page.getByRole('region', { name: 'What happens' }).waitFor();
};
const shots = [
  [
    'merge',
    '?view=page',
    async (page, wide) => {
      if (wide) await page.getByRole('button', { name: 'Merge into…' }).click();
      else await fromMenu(page, 'Merge into…');
      await pick(page);
    },
  ],
  [
    'merged-toast',
    '?view=page',
    async (page, wide) => {
      if (wide) await page.getByRole('button', { name: 'Merge into…' }).click();
      else await fromMenu(page, 'Merge into…');
      await pick(page);
      await dialog(page).getByRole('button', { name: 'Merge brand' }).click();
      await page.getByRole('button', { name: 'Undo', exact: true }).waitFor();
    },
  ],
  [
    'duplicates-merge',
    '?view=duplicates',
    async (page) => {
      await page.getByRole('button', { name: 'Merge…' }).click();
      await page.getByRole('region', { name: 'What happens' }).waitFor();
    },
  ],
  ['page-merged', '?view=page-merged', (page) => page.getByText(/Merged by Sara/).waitFor(), true],
  [
    'undo',
    '?view=page-merged',
    (page) => page.getByRole('button', { name: 'Undo merge…' }).first().click(),
  ],
  [
    'page-merged-chain',
    '?view=page-merged&state=chain',
    (page) => page.getByText(/Undo the later merge first/).waitFor(),
    true,
  ],
  [
    'history',
    '?view=page&pt=history',
    async (page) => {
      const merged = page
        .getByRole('list', { name: 'Changes to this brand' })
        .getByRole('listitem')
        .filter({ hasText: 'merged into this one' });
      await merged.getByRole('button').first().click();
    },
    true,
  ],
  ['archive', '?view=page', (page) => fromMenu(page, 'Archive…')],
  [
    'archive-leave',
    '?view=page',
    async (page) => {
      await fromMenu(page, 'Archive…');
      await page.getByRole('radio', { name: /Leave them/ }).click();
    },
  ],
  ['page-archived', '?view=page-archived', async () => {}, true],
  [
    'restore-refused',
    '?view=page-archived&state=taken',
    async (page) => {
      await page.getByRole('button', { name: 'Restore…' }).click();
      await page.getByRole('button', { name: 'Restore brand' }).click();
      await page.getByText(/is now a spelling of/).waitFor();
    },
  ],
  [
    'restored-toast',
    '?view=page-archived',
    async (page) => {
      await page.getByRole('button', { name: 'Restore…' }).click();
      await page.getByRole('button', { name: 'Restore brand' }).click();
      await page.getByRole('button', { name: 'Open', exact: true }).waitFor();
    },
  ],
];
const run = async (scheme, width) => {
  for (const [name, query, act, full = false] of shots) {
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
    await page.waitForTimeout(300);
    await act(page, width >= 640);
    await page.waitForTimeout(300);
    const over = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    );
    if (over) console.log(name, width, scheme, 'HORIZONTAL OVERFLOW');
    await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: full });
    await ctx.close();
  }
};
try {
  await Promise.all(
    ['light', 'dark'].flatMap((scheme) => [1280, 375].map((width) => run(scheme, width))),
  );
} finally {
  await browser.close();
  server.close();
}
