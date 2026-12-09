import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// Screenshots of the seller bulk edit review page (seller assistant phase 2), not part of CI: the
// review, the over-20% filter, the second look, saved, stock to 0, expired and gone, at desktop and
// phone widths, light and dark. From apps/seller:
//
//   VITE_PATH=<vite package> PLAYWRIGHT_PATH=<playwright> CHROME_PATH=<chrome> \
//     node test/bulk-edit-shots/run.mjs <out-dir>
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
const ready = (page) => page.getByText('Goes live when saved').first().waitFor();
const scenarios = {
  review: ready,
  filtered: async (page) => {
    await ready(page);
    await page.getByRole('button', { name: /^Over 20%/ }).click();
  },
  'second-look': async (page) => {
    await ready(page);
    await page.getByRole('button', { name: /^Save \d+ changes$/ }).click();
    await page.getByText('Look again before saving').waitFor();
  },
  saved: async (page) => {
    await ready(page);
    await page.getByRole('button', { name: /^Save \d+ changes$/ }).click();
    await page.getByRole('button', { name: 'Save anyway' }).click();
    await page.getByText(/changes saved/).waitFor();
  },
  stock: async (page) => {
    await page.getByText('Stock now 2').first().waitFor();
    await page.getByRole('button', { name: /^Save \d+ changes$/ }).click();
    await page.getByText('Look again before saving').waitFor();
  },
  expired: (page) => page.getByText(/that time is over/).waitFor(),
  gone: (page) => page.getByText('These suggestions are no longer open').waitFor(),
};
for (const scheme of ['light', 'dark']) {
  for (const [name, act] of Object.entries(scenarios)) {
    for (const width of [1280, 360]) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://127.0.0.1:${port}/?s=${name}`, { waitUntil: 'domcontentloaded' });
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
