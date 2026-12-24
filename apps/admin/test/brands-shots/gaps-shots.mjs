// Shots of what the Brands upgrade's design left (not part of CI): a refused Restore that offers the
// merge, that merge, the spellings with their products and similar unlinked names, the spellings
// an archived brand keeps, and a proposal's product count.
// Build first (`vite build --config vite.config.mjs`), then:
//   node test/brands-shots/gaps-shots.mjs <out-dir>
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
const refuse = async (page) => {
  await page.getByRole('button', { name: 'Restore…' }).click();
  await page.getByRole('button', { name: 'Restore brand' }).click();
  await page.getByText(/is now a spelling of/).waitFor();
};
const shots = [
  ['restore-merge', '?view=page-archived&state=taken', refuse],
  [
    'merge-archived',
    '?view=page-archived&state=taken',
    async (page) => {
      await refuse(page);
      await page.getByRole('button', { name: /^Merge into/ }).click();
      await page.getByRole('region', { name: 'What happens' }).waitFor();
    },
  ],
  ['spellings', '?view=page&pt=spellings', async () => {}],
  ['spellings-readonly', '?view=page-readonly&pt=spellings', async () => {}],
  ['spellings-archived', '?view=page-archived&pt=spellings', async () => {}],
  ['spellings-merged', '?view=page-merged&pt=spellings', async () => {}],
  ['proposal', '?view=page-draft', async () => {}, true],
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
