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
// A real small JPEG made in the page, so the picture preparation has something to read.
const pick = async (page, names) => {
  const files = await page.evaluate(async (list) => {
    const c = globalThis.document.createElement('canvas');
    c.width = 800;
    c.height = 800;
    c.getContext('2d').fillStyle = '#c33';
    c.getContext('2d').fillRect(0, 0, 800, 800);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg'));
    const buf = new Uint8Array(await blob.arrayBuffer());
    return list.map((name) => ({ name, mimeType: 'image/jpeg', data: Array.from(buf) }));
  }, names);
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles(
      files.map((f) => ({ name: f.name, mimeType: f.mimeType, buffer: Buffer.from(f.data) })),
    );
};
const MORE = Array.from({ length: 9 }, (_, i) => `lamb-cut-${String(i + 16).padStart(2, '0')}.jpg`);
const shots = {
  missing: { ready: 'Photos', act: async () => undefined },
  all: { ready: 'Photos', act: async () => undefined },
  sending: {
    ready: 'Photos',
    act: async (page) => {
      await pick(page, MORE);
      await page.getByRole('button', { name: /Upload 9 photos/ }).click();
      await page.getByText(/photos done/).waitFor();
    },
  },
  paused: {
    ready: 'Photos',
    act: async (page) => {
      await pick(page, MORE);
      await page.getByRole('button', { name: /Upload 9 photos/ }).click();
      await page.getByText('The upload was interrupted').waitFor();
    },
  },
  closed: {
    ready: 'Photos',
    act: async (page) => {
      await pick(page, MORE);
      await page.getByRole('button', { name: /Upload 9 photos/ }).click();
      await page.getByText('The photo step is over').waitFor();
    },
  },
  problems: {
    ready: 'Photos',
    act: async (page) => {
      await pick(page, ['lamb-cut-16.jpg', 'lamb-cut-17.jpg', 'lamb-cut-03.jpg', 'other.jpg']);
      await page.getByRole('button', { name: /Upload/ }).click();
      await page.getByText('Photos that were not added').waitFor();
    },
  },
  'zip-error': {
    view: 'missing',
    ready: 'Photos',
    act: async (page) => {
      await page.locator('input[type="file"][accept*="zip"]').setInputFiles({
        name: 'photos.zip',
        mimeType: 'application/zip',
        buffer: Buffer.from('not a zip at all'),
      });
      await page.getByText('The ZIP file can’t be used').waitFor();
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
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: true });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
