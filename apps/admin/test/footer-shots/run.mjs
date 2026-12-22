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
const shots = [
  ['footer', '#footer', (p) => p.getByRole('heading', { name: 'Link columns' }).waitFor()],
  ['footer-readonly', '#readonly', (p) => p.getByText(/view the footer but not change/).waitFor()],
  [
    'footer-dirty',
    '#footer',
    async (p) => {
      await p.getByLabel('About text').fill('A new about text.');
      await p.getByRole('switch', { name: 'Show the Back to top button' }).click();
      await p.getByText('Save the draft first.').first().waitFor();
    },
  ],
  [
    'footer-preview',
    '#footer',
    async (p) => {
      await p.getByRole('button', { name: 'Preview' }).click();
      await p.getByTestId('footer-preview').waitFor();
    },
  ],
  [
    'footer-preview-mobile',
    '#footer',
    async (p) => {
      await p.getByRole('button', { name: 'Preview' }).click();
      await p.getByRole('button', { name: 'Mobile' }).click();
      await p.getByTestId('footer-preview').waitFor();
    },
  ],
  [
    'footer-history',
    '#footer',
    async (p) => {
      await p.getByRole('button', { name: 'Version history' }).click();
      await p.getByRole('dialog').waitFor();
    },
  ],
];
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
        fullPage: !name.startsWith('footer-preview'),
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
