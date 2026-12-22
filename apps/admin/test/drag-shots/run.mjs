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
  const f = join(dist, p === '/' ? 'index.html' : p);
  if (!existsSync(f)) {
    res.writeHead(404).end();
    return;
  }
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
}).listen(0);
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const rice = (p) => p.locator('[data-row-id="0190a000-0000-7000-8000-000000000002"]');
const dialogShot =
  (item, steps = async () => {}) =>
  async (p) => {
    await p.getByRole('button', { name: /^More actions for/ }).click();
    await p.getByRole('menuitem', { name: item }).click();
    await p.getByRole('dialog').waitFor();
    await steps(p);
  };
const shots = [
  [
    'handle',
    2,
    async (p) => {
      await rice(p).hover();
    },
  ],
  [
    'dragging',
    2,
    async (p) => {
      const from = await rice(p).locator('[data-drag-handle]').boundingBox();
      const to = await p
        .locator('[data-row-id="0190a000-0000-7000-8000-000000000003"]')
        .boundingBox();
      await p.mouse.move(from.x + 6, from.y + 6);
      await p.mouse.down();
      await p.mouse.move(from.x + 6, from.y + 20, { steps: 4 });
      await p.mouse.move(to.x + 40, to.y + to.height - 4, { steps: 8 });
    },
  ],
  [
    'undo',
    2,
    async (p) => {
      await rice(p).focus();
      await p.keyboard.press('Alt+ArrowDown');
      await p.getByRole('button', { name: /^Undo moving/ }).waitFor();
    },
  ],
  [
    'move-dialog',
    2,
    dialogShot(/^Move to another parent/, async (p) => {
      await p.getByRole('radio', { name: /Oils/ }).check();
    }),
  ],
  [
    'merge-dialog',
    2,
    dialogShot(/^Merge into another category/, async (p) => {
      await p.getByRole('radio', { name: /Olive oil/ }).check();
    }),
  ],
  [
    'close-guard',
    2,
    dialogShot(/^Archive/, async (p) => {
      await p.getByLabel('Reason').fill('No longer sold here');
      await p.getByRole('button', { name: 'Cancel' }).click();
      await p.getByText('Discard what you wrote?').waitFor();
    }),
  ],
];
for (const width of [375, 1280]) {
  for (const scheme of ['light', 'dark']) {
    for (const [name, n, steps] of shots) {
      const ctx = await browser.newContext({
        viewport: { width, height: width === 375 ? 800 : 900 },
        colorScheme: scheme,
      });
      const page = await ctx.newPage();
      const dialogShotName = name.endsWith('dialog') || name === 'close-guard';
      if (dialogShotName) await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(`http://localhost:${port}/?c=${n}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByRole('heading', { level: 1 }).waitFor();
      await page.getByRole('tree').waitFor();
      if (width === 1280 || name.endsWith('dialog') || name === 'close-guard')
        await page.getByRole('heading', { level: 2 }).waitFor();
      try {
        await steps(page);
      } catch (e) {
        console.log('skip', name, width, String(e).split('\n')[0]);
        await ctx.close();
        continue;
      }
      if (dialogShotName) {
        // The summary pane is hidden below 1024 px (a pick opens the category page there); the dialog
        // is the same component, so show the pane to photograph it at the phone width.
        await page.addStyleTag({ content: 'aside[aria-label] { display: block !important; }' });
        await page.setViewportSize({ width, height: width === 375 ? 800 : 900 });
      }
      await page.waitForTimeout(250);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `${name}-${width}-${scheme}.jpg`),
        type: 'jpeg',
        quality: 72,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
