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
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const { chromium } = createRequire(process.env.PW_PATH ?? import.meta.url)('playwright');
const browser = await chromium.launch();

// Each shot: the view, a ready text and what to do before the screenshot.
const shots = {
  off: { ready: 'The cutout engine is off', act: async () => undefined },
  dialog: {
    view: 'off',
    ready: 'The cutout engine is off',
    act: async (page) => {
      await page.getByLabel(/On this server/).check();
      await page.getByRole('button', { name: 'Turn on…' }).click();
      await page.getByRole('dialog').waitFor();
    },
  },
  on: { ready: 'The cutout engine is on', act: async () => undefined },
  viewer: { ready: 'The cutout engine is on', act: async () => undefined },
  'studio-off': { ready: 'The cutout engine is off', act: async () => undefined },
  banner: { ready: 'The photo cutout engine is on', act: async () => undefined },
  'studio-on': { ready: 'The photo studio is on', act: async () => undefined },
  reprocess: { ready: 'The photo studio is on', act: async () => undefined },
  'reprocess-dialog': {
    view: 'reprocess',
    ready: 'The photo studio is on',
    act: async (page) => {
      await page.getByRole('button', { name: 'Re-process all photos' }).click();
      await page.getByRole('dialog').waitFor();
    },
  },
  'check-found': {
    ready: 'The photo studio is on',
    act: async (page) => {
      await page.locator('input[type="file"]').setInputFiles({
        name: 'copy.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from([255, 216, 255, 224]),
      });
      await page.getByText('This is a Mondapac photo').waitFor();
      await page.getByText('Check a photo').first().scrollIntoViewIfNeeded();
    },
  },
  'check-none': {
    ready: 'The photo studio is on',
    act: async (page) => {
      await page.locator('input[type="file"]').setInputFiles({
        name: 'copy.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.from([255, 216, 255, 224]),
      });
      await page.getByText('No mark found').waitFor();
    },
  },
  'studio-edit': {
    view: 'off',
    ready: 'The photo studio is off',
    act: async (page) => {
      await page.getByLabel('Background colour').fill('#F7F7F7');
      await page.getByLabel('Product fills (%)').fill('120');
      await page.getByRole('button', { name: 'Save' }).first().click();
    },
  },
};
const widths = (process.env.WIDTHS ?? '1280,390').split(',').map(Number);
const scale = Number(process.env.SCALE ?? '1');
for (const [name, { view, ready, act }] of Object.entries(shots)) {
  if (process.env.ONLY && process.env.ONLY !== name) continue;
  for (const scheme of ['light', 'dark']) {
    for (const width of widths) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: scale,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/?view=${view ?? name}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByText(ready, { exact: true }).first().waitFor();
      await act(page);
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `${name}-${width}-${scheme}.png`),
        fullPage: name !== 'dialog' && name !== 'reprocess-dialog',
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
