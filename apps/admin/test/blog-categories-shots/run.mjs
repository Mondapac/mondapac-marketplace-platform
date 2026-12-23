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

const ready = (page) => page.getByText('Seller stories').first().waitFor();
const openRow = async (page, name) => {
  await ready(page);
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await page.getByRole('region', { name }).waitFor();
};
const menu = async (page, row, item) => {
  await ready(page);
  await page.getByRole('button', { name: `Actions for ${row}` }).click();
  await page.getByRole('menuitem', { name: item }).click();
};
// Each shot: what to do before the screenshot, and whether the shot is the whole page.
const shots = {
  list: [ready, true],
  drag: [
    async (page) => {
      await ready(page);
      const handle = page.locator('li[data-category-id$="000000000006"] [title^="Drag"]');
      const target = page.locator('li[data-category-id$="000000000001"]');
      const from = await handle.boundingBox();
      const to = await target.boundingBox();
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + 20, from.y - 10, { steps: 4 });
      await page.mouse.move(from.x + 60, to.y + to.height * 0.75, { steps: 12 });
    },
    false,
  ],
  'drag-top': [
    async (page) => {
      await ready(page);
      const handle = page.locator('li[data-category-id$="000000000006"] [title^="Drag"]');
      const target = page.locator('li[data-category-id$="000000000001"]');
      const from = await handle.boundingBox();
      const to = await target.boundingBox();
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + 4, from.y - 10, { steps: 4 });
      await page.mouse.move(from.x + 4, to.y + to.height * 0.2, { steps: 12 });
    },
    false,
  ],
  toggle: [
    async (page) => {
      await ready(page);
      await page.getByRole('switch', { name: 'Shown on site: Seller stories' }).click();
      await page.getByText('Seller stories is hidden from the site.').waitFor();
    },
    false,
  ],
  panel: [(page) => openRow(page, 'Quick dinners'), false],
  seo: [
    async (page) => {
      await openRow(page, 'Quick dinners');
      await page.getByRole('tab', { name: 'Search (SEO)' }).click();
    },
    false,
  ],
  unsaved: [
    async (page) => {
      await openRow(page, 'Quick dinners');
      await page.getByLabel('Name (en-AU)').fill('Quick halal dinners');
      await page.getByRole('region', { name: 'Unsaved changes' }).waitFor();
    },
    false,
  ],
  leave: [
    async (page) => {
      await openRow(page, 'Quick dinners');
      await page.getByLabel('Name (en-AU)').fill('Quick halal dinners');
      const wide = page.viewportSize().width >= 1024;
      if (wide) await page.getByRole('button', { name: /^Ramadan/ }).click();
      else await page.getByRole('button', { name: 'Close' }).click();
      await page.getByText('Leave without saving?').waitFor();
    },
    false,
  ],
  'move-under': [
    async (page) => {
      await menu(page, 'News', 'Move under…');
      await page.getByRole('radio', { name: 'Recipes' }).check();
    },
    false,
  ],
  merge: [
    async (page) => {
      await menu(page, 'Ramadan', 'Merge into…');
      await page.getByLabel('Merge into').selectOption({ label: 'Recipes › Quick dinners' });
    },
    false,
  ],
  archive: [(page) => menu(page, 'Recipes', 'Archive…'), false],
  merged: [
    async (page) => {
      await ready(page);
      await page.getByRole('radio', { name: 'Merged (1)' }).click();
      await page.getByText('Merged into News').waitFor();
    },
    true,
  ],
};
const only = process.env.SHOTS?.split(',');
const wideOnly = ['drag', 'drag-top'];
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
