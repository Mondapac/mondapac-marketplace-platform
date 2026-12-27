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
  { stdio: 'inherit' },
);
const dist = join(here, 'dist');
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
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const button = (page, name) => page.getByRole('button', { name });
/** Each case: the state and what is done before the picture. */
const cases = {
  form: ['form', (page) => page.getByText('Registered', { exact: true }).click()],
  errors: ['form', (page) => button(page, 'Send report').click()],
  open: ['open'],
  'take-back': ['open', (page) => button(page, 'Take report back').click()],
  'turned-down': ['turned-down'],
  matched: ['matched'],
  none: ['none'],
};
for (const [name, [view, act]] of Object.entries(cases)) {
  for (const width of [1280, 375]) {
    for (const scheme of ['light', 'dark']) {
      const viewport = { width, height: 900 };
      const ctx = await browser.newContext({ viewport, colorScheme: scheme });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/?v=${view}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByRole('heading', { name: 'GST status', exact: true }).waitFor();
      await act?.(page);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      if (over) console.log(name, width, scheme, 'overflows');
      const path = join(out, `gst-status-${name}-${width}-${scheme}.jpg`);
      await page.screenshot({ path, type: 'jpeg', quality: 75, fullPage: true });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
