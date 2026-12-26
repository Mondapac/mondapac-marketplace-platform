import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// Screenshots of the seller price list page (seller assistant phase 1, PR 6 and 7), not part of CI:
// the input, the result with its suggestions (kept, edited, saved) and a refused read at desktop and phone widths, light and dark. From apps/seller:
//
//   VITE_PATH=<vite package> PLAYWRIGHT_PATH=<playwright> CHROME_PATH=<chrome> \
//     node test/price-list-shots/run.mjs <out-dir>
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
const dist = process.env.SHOTS_DIST ?? join(here, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const f = join(dist, p === '/' ? 'index.html' : p);
  if (!existsSync(f)) return void res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
}).listen(0);
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch({
  args: ['--no-proxy-server'],
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
});
const fill = async (page) => {
  await page
    .getByLabel('Paste your list')
    .fill('SKU\tName\tPrice\tStock\nRICE-5\tBasmati rice\t19.90\t40');
  await page.getByLabel('These prices include any GST').check();
};
const read = async (page) => {
  await fill(page);
  await page.getByRole('button', { name: 'Read the list' }).click();
};
const pickPhoto = async (page) => {
  await page.getByLabel('These prices include any GST').check();
  await page.locator('input[type="file"][accept*="pdf"]').setInputFiles({
    name: 'list.png',
    mimeType: 'image/png',
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  });
};
const scenarios = {
  // Phase 4: a picture or PDF read into a table the seller checks.
  'photo-input': async (page) => {
    await page.getByText('Read a photo or PDF').waitFor();
  },
  'photo-check': async (page) => {
    await pickPhoto(page);
    await page.getByRole('heading', { name: 'Check the table' }).waitFor();
  },
  'photo-refused': async (page) => {
    await pickPhoto(page);
    await page.getByRole('alert').waitFor();
  },
  input: async (page) => {
    await page.getByLabel('Paste your list').waitFor();
  },
  'input-filled': fill,
  result: async (page) => {
    await read(page);
    await page.getByText('Goes live when saved').waitFor();
  },
  // PR 7: the seller changes the price (a big change, previewed as held) and drops the stock.
  'staged-edited': async (page) => {
    await read(page);
    await page.getByText('Goes live when saved').waitFor();
    await page.getByLabel('New price for line 2').fill('24.90');
    await page.getByRole('button', { name: 'Drop the stock suggestion for Basmati rice' }).click();
    await page.getByText('Will be reviewed: a big change').waitFor();
  },
  saved: async (page) => {
    await read(page);
    await page.getByText('Goes live when saved').waitFor();
    await page.getByRole('button', { name: 'Save 2 changes' }).click();
    await page.getByText('Stock saved: 40').waitFor();
  },
  'result-filtered': async (page) => {
    await read(page);
    await page.getByRole('button', { name: /^Already selling/ }).click();
  },
  // The set's 30 minutes are over: read-only fields, no save bar.
  expired: async (page) => {
    await read(page);
    await page.getByText(/have expired/).waitFor();
  },
  error: async (page) => {
    await read(page);
    await page.getByRole('alert').waitFor();
  },
};
for (const scheme of ['light', 'dark']) {
  for (const [name, act] of Object.entries(scenarios)) {
    if (process.argv[3] !== undefined && !new RegExp(process.argv[3]).test(name)) continue;
    for (const width of [1280, 360]) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(
        `http://127.0.0.1:${port}/?s=${['error', 'expired', 'photo-refused'].includes(name) ? name : 'result'}`,
        {
          waitUntil: 'domcontentloaded',
        },
      );
      await page.getByRole('button', { name: 'Read the list' }).waitFor();
      if (name.startsWith('photo')) await page.getByText('Read a photo or PDF').waitFor();
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await act(page);
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: true });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
