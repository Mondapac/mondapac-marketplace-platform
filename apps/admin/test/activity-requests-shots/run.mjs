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
}).listen(0);
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const views = ['list', 'all', 'approve', 'turn-down', 'bulk-approve', 'activities-header'];
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 768, 375]) {
    for (const name of views) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(
        `http://localhost:${port}/${name === 'activities-header' ? '?page=activities' : ''}`,
      );
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      if (name === 'activities-header') {
        await page.getByRole('link', { name: 'Requests (3)' }).waitFor();
      } else {
        await page.getByText('Al-Noor Halal Meats').first().waitFor();
      }
      if (name === 'all') {
        await page.getByRole('button', { name: /^All/ }).first().click();
        await page.getByText('Spice Route').first().waitFor();
      }
      if (name === 'approve' || name === 'turn-down') {
        await page.getByRole('button', { name: 'Actions for Al-Noor Halal Meats' }).click();
        await page
          .getByRole('menuitem', { name: name === 'approve' ? 'Approve…' : 'Turn down…' })
          .click();
        await page.getByRole('dialog').waitFor();
        if (name === 'turn-down') {
          await page
            .getByRole('dialog')
            .getByLabel('Reason for the seller')
            .fill('Please upload your butcher licence first, then ask again.');
        }
      }
      if (name === 'bulk-approve') {
        for (const store of ['Al-Noor Halal Meats', 'Bay Fresh Fish']) {
          await page
            .getByRole('checkbox', { name: `Select ${store}` })
            .first()
            .check();
        }
        await page.getByRole('button', { name: /^Bulk action/ }).click();
        await page.getByRole('menuitem', { name: 'Approve ticked…' }).click();
        await page.getByRole('dialog').waitFor();
      }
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
