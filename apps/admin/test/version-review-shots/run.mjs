import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.argv[2] ?? join(here, 'out');
// Sample photos: <name>-original.jpg and <name>-studio.jpg for flour, oil and pasta.
const photos = process.env.PHOTOS;
if (!photos) throw new Error('set PHOTOS to the folder of the sample photos');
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
// Photo n (last digits of the id) -> a sample.
const sample = { '01': 'oil', '03': 'flour', '04': 'pasta', '05': 'oil' };
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const photo = /\/images\/[0-9a-f-]*(\d\d)\/(thumb|large)$/.exec(url.pathname);
  if (photo !== null) {
    const name = sample[photo[1]] ?? 'oil';
    const version = url.searchParams.get('version') === 'studio' ? 'studio' : 'original';
    res
      .writeHead(200, { 'content-type': 'image/jpeg' })
      .end(readFileSync(join(photos, `${name}-${version}.jpg`)));
    return;
  }
  const p = url.pathname;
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

const shots = {
  // The tax category against its category's, with the reason field above Approve (tax PR 1.4).
  tax: {
    query: '?tax',
    full: true,
    act: async (page) => {
      await page.getByText('This oil is sold as a cosmetic').waitFor();
    },
  },
  // Every check ticked, only the reason is missing.
  'tax-ticked': {
    query: '?tax',
    act: async (page) => {
      for (const box of await page.getByRole('checkbox').all()) await box.check();
      await page.getByText('Write why you accept the tax category to approve.').waitFor();
    },
  },
  photos: { act: async () => undefined, clip: true },
  // Photo 2: the Original forced (PR 2), with Allow studio.
  compare: {
    act: async (page) => {
      await page.getByRole('button', { name: 'Photo studio: Photo 2' }).click();
      await page.getByRole('dialog').waitFor();
    },
  },
  // Photo 1 after Use original: the lock note and the shown version moved.
  forced: {
    act: async (page) => {
      await page.getByRole('button', { name: 'Photo studio: Photo 1' }).click();
      await page.getByRole('dialog').waitFor();
      await page.getByRole('button', { name: 'Use original' }).click();
      await page.getByText('Mondapac set the original', { exact: false }).waitFor();
    },
  },
  // Photo 2 (warnings): Looks fine pressed (photo studio 3d-2).
  'looks-fine': {
    act: async (page) => {
      await page.getByRole('button', { name: 'Photo studio: Photo 2' }).click();
      await page.getByRole('dialog').waitFor();
      await page.getByRole('button', { name: 'Looks fine', exact: true }).click();
      await page.getByText('no longer counts in Photo needs attention', { exact: false }).waitFor();
    },
  },
  // Photo 4: marked Looks fine before; the dialog says so and offers Undo.
  'looks-fine-marked': {
    act: async (page) => {
      await page.getByRole('button', { name: 'Photo studio: Photo 4' }).click();
      await page.getByRole('dialog').waitFor();
    },
  },
  // Photo 4: no studio version, Re-process pressed.
  reprocess: {
    act: async (page) => {
      await page.getByRole('button', { name: 'Photo studio: Photo 4' }).click();
      await page.getByRole('dialog').waitFor();
      await page.getByRole('button', { name: 'Re-process' }).click();
      await page.getByText('Re-processing is queued', { exact: false }).waitFor();
    },
  },
};
const widths = (process.env.WIDTHS ?? '1280,390').split(',').map(Number);
for (const [name, { act, clip, query = '', full = false }] of Object.entries(shots)) {
  if (process.env.ONLY && process.env.ONLY !== name) continue;
  for (const scheme of ['light', 'dark']) {
    for (const width of widths) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/${query}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByText('Photo 1', { exact: true }).first().waitFor();
      await page.waitForLoadState('networkidle');
      await act(page);
      await page.waitForTimeout(400);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      const file = join(out, `${name}-${width}-${scheme}.png`);
      if (clip) {
        // The Photos card only.
        const card = page
          .getByRole('heading', { name: 'Photos' })
          .locator('xpath=ancestor::section[1]');
        await card.screenshot({ path: file });
      } else {
        await page.screenshot({ path: file, fullPage: full });
      }
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
