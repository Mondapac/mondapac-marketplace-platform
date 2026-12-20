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
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const views = (process.env.VIEWS ?? 'page,remove,new').split(',');
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 375]) {
    for (const name of views) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/?view=${name}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      if (name === 'new') await page.getByLabel('English (required)').fill('Fishmonger');
      else await page.getByText('Revision 3').first().waitFor();
      if (name === 'remove') {
        await page.getByRole('checkbox', { name: 'Spices and herbs' }).uncheck();
        await page
          .getByText(/out of reach for 9 sellers/)
          .first()
          .waitFor();
      }
      await page.waitForTimeout(600);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: true });
      if (name === 'page') {
        // The Review checklist card on its own (phase 5).
        const card = page
          .getByRole('heading', { name: 'Review checklist' })
          .locator('xpath=ancestor::section[1]');
        if ((await card.count()) > 0)
          await card.screenshot({ path: join(out, `checklist-${width}-${scheme}.png`) });
      }
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
