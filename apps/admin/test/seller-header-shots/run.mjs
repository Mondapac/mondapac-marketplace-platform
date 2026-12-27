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
const dist = process.env.SHOTS_DIST ?? join(here, 'dist');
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
}).listen(0);
const port = server.address().port;
const requireFrom = createRequire(import.meta.url);
const { chromium } = process.env.PLAYWRIGHT_PATH
  ? requireFrom(process.env.PLAYWRIGHT_PATH)
  : requireFrom('playwright');
const browser = await chromium.launch();
// name, scenario, what to do before the shot
const views = [
  ['admin-seller-header-approved', 'approved', null],
  ['admin-seller-header-approved-menu', 'approved', 'menu'],
  ['admin-seller-header-suspended', 'suspended', null],
  ['admin-seller-header-pending', 'pending', null],
  ['admin-seller-header-rejected', 'rejected', null],
  ['admin-seller-header-allow-reapply', 'rejected', 'allow-reapply'],
  ['admin-seller-tab-overview', 'tab-overview', null],
  ['admin-seller-tab-overview-new', 'tab-overview-new', null],
  ['admin-seller-tab-overview-limited', 'tab-overview-limited', null],
  ['admin-seller-tab-money', 'tab-money', null],
  ['admin-seller-tab-money-leave', 'tab-money', 'leave'],
];
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 375]) {
    for (const [name, scenario, step] of views) {
      const ctx = await browser.newContext({
        viewport: { width, height: scenario.startsWith('tab-') ? 900 : 360 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/?s=${scenario}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByRole('heading', { level: 1 }).waitFor();
      if (step === 'menu') {
        await page.getByRole('button', { name: 'More actions' }).click();
        await page.getByRole('menu').waitFor();
      }
      if (step === 'allow-reapply') {
        await page.getByRole('button', { name: 'Allow one more application' }).click();
        await page.getByRole('dialog').waitFor();
      }
      if (step === 'leave') {
        await page.getByRole('textbox').first().fill('9.5');
        await page.getByRole('link', { name: 'Overview' }).click();
        await page.getByRole('dialog').waitFor();
      }
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `${name}-${width}-${scheme}.png`),
        fullPage: scenario.startsWith('tab-overview'),
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
