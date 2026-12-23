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
// The Preview window's frame: SITE_DIST is a built page of the buyer site; without it, a blank page.
const siteDist = process.env.SITE_DIST;
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/popup-preview' && siteDist === undefined) {
    res.writeHead(200, { 'content-type': 'text/html' }).end('<p>Buyer site</p>');
    return;
  }
  const site = siteDist !== undefined && (p === '/popup-preview' || !existsSync(join(dist, p)));
  const f = join(site ? siteDist : dist, p === '/' || !extname(p) ? 'index.html' : p);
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
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const openPreview = async (page, size) => {
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await page.locator('iframe').waitFor();
  await page.getByText('Loading the preview').waitFor({ state: 'detached' });
  if (size !== undefined) await page.getByRole('button', { name: size, exact: true }).click();
  await page.waitForTimeout(800);
};
// SHOT=<name>[,<name>] renders those only.
const names = process.env.SHOT?.split(',');
const shots = [
  ['list', '#list', (p) => p.getByText('Eid specials').first().waitFor()],
  ['editor-new', '#new', (p) => p.getByRole('textbox').first().waitFor()],
  ['editor-draft', '#draft', (p) => p.getByRole('textbox').first().waitFor()],
  ['editor-blocked', '#blocked', (p) => p.getByText('A word that is not allowed').waitFor()],
  ['editor-pending', '#pending', (p) => p.getByRole('textbox').first().waitFor()],
  ['editor-performance', '#performance', (p) => p.getByText('On phones').waitFor()],
  ['editor-review', '#review', (p) => p.getByRole('dialog').waitFor()],
  ['editor-preview', '#draft', (p) => openPreview(p)],
  ['editor-preview-phone', '#draft', (p) => openPreview(p, 'Phone')],
].filter(([name]) => names === undefined || names.includes(name));
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 375]) {
    for (const [name, hash, ready] of shots) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/${hash}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await ready(page);
      await page.waitForTimeout(250);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `${name}-${width}-${scheme}.png`),
        fullPage: !name.includes('preview'),
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
