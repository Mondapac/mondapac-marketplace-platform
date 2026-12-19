import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// Business activities card screenshots (business activities v2 phase 3), not part of CI. From apps/seller:
//   VITE_PATH=<path to the vite package> node test/business-activities-shots/run.mjs <out-dir>
const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.argv[2] ?? join(here, 'out');
mkdirSync(out, { recursive: true });
const vitePath = process.env.VITE_PATH;
if (!vitePath) throw new Error('set VITE_PATH to the vite package folder');
execFileSync(
  'node',
  [join(vitePath, 'bin/vite.js'), 'build', '--config', join(here, 'vite.config.mjs')],
  {
    stdio: 'inherit',
    env: process.env,
  },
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
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const all = (process.env.SHOTS_ONLY ?? '').split(',').filter(Boolean);
if (all.length === 0) {
  all.push(
    'card',
    'open',
    'turned-down',
    'none',
    'load-error',
    'dialog',
    'dialog-unchanged',
    'dialog-too-many',
    'dialog-open-exists',
  );
}
for (const scheme of ['light', 'dark']) {
  for (const scenario of all) {
    for (const width of [1280, 768, 375]) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/?s=${scenario}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.waitForTimeout(200);
      if (scenario.startsWith('dialog-')) {
        // Unchanged sends as it opened; the API refusals first remove Bakery.
        if (scenario !== 'dialog-unchanged') {
          await page.getByRole('button', { name: 'Remove Bakery' }).click();
        }
        await page.getByRole('button', { name: 'Send request' }).click();
        await page.waitForTimeout(200);
      }
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(scenario, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `${scenario}-${width}-${scheme}.png`),
        fullPage: true,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
