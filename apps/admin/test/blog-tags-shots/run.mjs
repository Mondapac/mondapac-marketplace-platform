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
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);

const ready = (page) => page.getByText('lamb recipes').first().waitFor();
const tick = (page, name) =>
  page
    .getByRole('checkbox', { name: `Select ${name}` })
    .first()
    .check();
const bulk = async (page, item) => {
  await page
    .getByRole('button', { name: /Bulk action/ })
    .first()
    .click();
  await page.getByRole('menuitem', { name: item }).click();
};
const openRow = async (page, name) => {
  await ready(page);
  await page
    .getByRole('button', { name: `Actions for ${name}` })
    .first()
    .click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  await page.getByRole('region', { name }).waitFor();
};
// Each shot: what to do before the screenshot, and whether the shot is the whole page.
const shots = {
  list: [ready, true],
  selected: [
    async (page) => {
      await ready(page);
      await tick(page, 'Lamb');
      await tick(page, 'lamb recipes');
    },
    false,
  ],
  merge: [
    async (page) => {
      await ready(page);
      await tick(page, 'Lamb');
      await tick(page, 'lamb recipes');
      await bulk(page, 'Merge…');
      await page.getByText(/1 post had both/).waitFor();
    },
    false,
  ],
  delete: [
    async (page) => {
      await ready(page);
      await tick(page, 'Mid-autumn');
      await tick(page, 'Lamb');
      await tick(page, 'Eid');
      await bulk(page, 'Delete…');
      await page.getByText(/will be skipped/).waitFor();
    },
    false,
  ],
  panel: [(page) => openRow(page, 'Lamb'), false],
  new: [
    async (page) => {
      await ready(page);
      await page.getByRole('button', { name: 'Add tag' }).first().click();
      await page.getByLabel('Name (en-AU)').fill('Lamb dishes');
      await page.getByRole('button', { name: 'Use Lamb instead' }).waitFor();
    },
    false,
  ],
  hidden: [
    async (page) => {
      await ready(page);
      await page.getByRole('button', { name: 'Actions for Saffron' }).first().click();
      await page.getByRole('menuitem', { name: 'Hide from site' }).click();
      await page.getByText('“Saffron” is hidden from the site. Posts keep it.').waitFor();
    },
    false,
  ],
  filter: [
    async (page) => {
      await ready(page);
      await page
        .getByRole('button', { name: /^Filter/ })
        .first()
        .click();
      await page.waitForTimeout(200);
    },
    false,
  ],
};
const only = process.env.SHOTS?.split(',');
const wideOnly = [];
for (const scheme of ['light', 'dark']) {
  for (const [width, height] of [
    [1280, 900],
    [375, 812],
  ]) {
    for (const [name, [act, full]] of Object.entries(shots)) {
      if (only !== undefined && !only.includes(name)) continue;
      if (width < 768 && wideOnly.includes(name)) continue;
      const ctx = await browser.newContext({
        viewport: { width, height },
        colorScheme: scheme,
        deviceScaleFactor: 1,
        isMobile: width < 768,
        hasTouch: width < 768,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await act(page);
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: full });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
