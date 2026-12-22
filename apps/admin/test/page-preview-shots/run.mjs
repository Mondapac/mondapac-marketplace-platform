import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Screenshots of the page editor's Preview (PR 1.1), not part of CI. Needs the buyer site running
// at http://storefront.localhost:3003 with PAGE_PREVIEW_FRAME_ORIGINS=AU=http://admin.localhost:3002
// and an API (or a stand-in) that answers POST search/page-preview. Serves this harness at
// http://admin.localhost:3002 (stop the admin panel first).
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
const STOREFRONT = 'http://storefront.localhost:3003';
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const f = join(dist, p === '/' || !extname(p) ? 'index.html' : p);
  if (!existsSync(f)) {
    res.writeHead(404).end();
    return;
  }
  res
    .writeHead(200, {
      'content-type': types[extname(f)] ?? 'application/octet-stream',
      // The panel's own policy on the Content pages (src/server/security-headers.ts).
      'content-security-policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src ${STOREFRONT}; frame-ancestors 'none'`,
    })
    .end(readFileSync(f));
}).listen(3002);
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const framed = async (p) => {
  await p.frameLocator('iframe').getByText('Links in this preview open the live site.').waitFor();
  await p.waitForTimeout(600);
};
const open = async (p) => {
  await p.getByRole('button', { name: 'Preview', exact: true }).click();
  await framed(p);
};
const shots = [
  ['header', '', 1280, (p) => p.getByRole('button', { name: 'Publish' }).waitFor()],
  ['header-reader', 'reader', 1280, (p) => p.getByRole('button', { name: 'Preview' }).waitFor()],
  ['desktop', '', 1440, open],
  [
    'tablet',
    '',
    1440,
    async (p) => (await open(p), p.getByRole('button', { name: 'Tablet' }).click()),
  ],
  [
    'phone',
    '',
    1440,
    async (p) => (await open(p), p.getByRole('button', { name: 'Phone' }).click()),
  ],
  [
    'published',
    '',
    1440,
    async (p) => {
      await open(p);
      await p.getByRole('radio', { name: 'Published' }).click();
      await p
        .frameLocator('iframe')
        .getByText('Published: what buyers see now.', { exact: false })
        .waitFor();
      await p.waitForTimeout(600);
    },
  ],
  ['only-published', 'published', 1440, open],
  [
    'admin-on-phone',
    '',
    390,
    async (p) => (await open(p), p.getByRole('button', { name: 'Phone' }).click()),
  ],
  [
    'refused',
    'refused',
    1280,
    async (p) => {
      await p.getByRole('button', { name: 'Preview', exact: true }).click();
      await p.getByText(/buyer site address is not set/).waitFor();
    },
  ],
];
for (const scheme of ['light', 'dark']) {
  for (const [name, hash, width, ready] of shots) {
    const ctx = await browser.newContext({
      viewport: { width, height: width < 500 ? 844 : 960 },
      colorScheme: scheme,
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    await page.goto(`http://admin.localhost:3002/#${hash}`);
    await page.evaluate(
      (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
      scheme,
    );
    await ready(page);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(out, `${name}-${scheme}.png`) });
    await ctx.close();
  }
}
// The buyer site on its own: the strip, a phone, and a spent link.
for (const scheme of ['light', 'dark']) {
  for (const [name, token, width] of [
    ['site-draft', 'Dra9', 1280],
    ['site-draft-phone', 'Dra9', 390],
    ['site-ended', 'End1', 1280],
  ]) {
    const ctx = await browser.newContext({
      viewport: { width, height: width < 500 ? 844 : 900 },
      colorScheme: scheme,
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    await page.goto(`${STOREFRONT}/page-preview?token=mpp1_${token.padEnd(43, 'x')}`);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: join(out, `${name}-${scheme}.png`), fullPage: true });
    await ctx.close();
  }
}
await browser.close();
server.close();
