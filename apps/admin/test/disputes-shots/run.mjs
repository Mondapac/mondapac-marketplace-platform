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
// The page of each picture; `ONLY=case,pack` takes just those.
const PAGES = { list: '', filter: '', case: '?page=case', owner: '?page=case', pack: '?page=pack' };
const only = process.env.ONLY?.split(',') ?? Object.keys(PAGES);
const READY = { case: 'Owner and notes', owner: 'Owner and notes', pack: 'Order and receipt' };
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 768, 375]) {
    for (const name of only) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 2,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/${PAGES[name]}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      if (READY[name] === undefined) await page.getByRole('table').waitFor();
      else await page.getByRole('heading', { name: READY[name] }).waitFor();
      if (name === 'filter') {
        await page.getByRole('button', { name: /^Filter/ }).click();
        await page.getByRole('dialog').waitFor();
      }
      if (name === 'owner') {
        await page.getByRole('button', { name: 'Change…' }).click();
        await page.getByRole('dialog').waitFor();
      }
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `${name}-${width}-${scheme}.png`),
        fullPage: true,
      });
      await ctx.close();
    }
  }
}
// The pack as the browser prints it (what an admin saves and submits).
if (only.includes('pack')) {
  const page = await browser.newPage();
  await page.goto(`http://localhost:${port}/?page=pack`);
  await page.getByRole('heading', { name: 'Order and receipt' }).waitFor();
  await page.pdf({ path: join(out, 'pack.pdf'), format: 'A4', printBackground: true });
}
await browser.close();
server.close();
