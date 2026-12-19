// Extra shots of brands v2 phase 1: dialogs, the Duplicates page and the empty state (not part of CI).
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.argv[2] ?? join(here, 'out');
mkdirSync(out, { recursive: true });
const dist = join(here, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const f = join(dist, p === '/' || !extname(p) ? 'index.html' : p);
  if (!existsSync(f)) return res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
}).listen(0);
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();
const open = async (query, width = 1280) => {
  const ctx = await browser.newContext({ viewport: { width, height: 800 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(`http://localhost:${port}/${query}`);
  return page;
};
const shot = (page, name) => page.screenshot({ path: join(out, `${name}.png`) });
let page = await open('?view=duplicates');
await page.getByText('Not the same').first().waitFor();
await shot(page, 'duplicates-1280');
page = await open('?tab=empty');
await page.getByText('No brands here yet').waitFor();
await shot(page, 'empty-1280');
page = await open('');
await page.getByText('Al Noor Foods').waitFor();
await page.getByRole('checkbox', { name: 'Select Al Noor Foods' }).check();
for (const [item, name] of [
  ['Merge into…', 'dialog-merge'],
  ['Set origin country…', 'dialog-set-origin'],
  ['Archive…', 'dialog-archive'],
]) {
  await page.getByRole('button', { name: 'Bulk action' }).click();
  await page.getByRole('menuitem', { name: item }).click();
  await page.getByRole('dialog').waitFor();
  await page.waitForTimeout(300);
  await shot(page, name);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
}
await browser.close();
server.close();
