// Shots of brands upgrade PR 4.2 (not part of CI): the Similar brands card of a proposal (with
// brands, with none), «Use this brand…», Turn down with its ready reasons, and the Similar column.
// Build first (`vite build --config vite.config.mjs`), then:
//   node test/brands-shots/similar-shots.mjs <out-dir>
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
const card = (page) => page.getByRole('region', { name: /^Similar brands/ }).waitFor();
const shots = [
  ['proposal', '?view=page-draft', card, true],
  ['proposal-none', '?view=page-draft&state=none', card],
  [
    'use',
    '?view=page-draft',
    async (page) => {
      await page.getByRole('button', { name: 'Use this brand… Saffron Road Food' }).click();
      await dialog(page).getByRole('region', { name: 'What happens' }).waitFor();
    },
  ],
  [
    'turn-down',
    '?view=page-draft',
    async (page, wide) => {
      if (wide) await page.getByRole('button', { name: 'Turn down…' }).click();
      else {
        await page
          .getByRole('button', { name: /More actions for/ })
          .last()
          .click();
        await page.getByRole('menuitem', { name: 'Turn down…' }).click();
      }
      await dialog(page).getByRole('button', { name: 'Not enough detail' }).click();
    },
  ],
  [
    'list',
    '?tab=draft',
    async (page) => {
      await page.getByRole('button', { name: /^Proposed/ }).click();
      await page.getByRole('link', { name: 'Saffron Road Food', exact: true }).waitFor();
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
