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
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
});

const VIEWS = (
  process.env.VIEWS ??
  'list,empty,many,nothing,view-only,needs,needs-no-issuer,needs-closed,needs-exists,needs-view-only,needs-self,badges,suggest,form,apply,apply-missing,apply-changed,apply-renew,apply-view-only,review-answers,review-changed,status-answers'
).split(',');
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 768, 375]) {
    for (const view of VIEWS) {
      const page = await browser.newPage({
        viewport: { width, height: 812 },
        colorScheme: scheme,
      });
      await page.goto(`http://localhost:${port}/?view=${view}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page
        .locator(view === 'suggest' ? 'dialog[open]' : view === 'badges' ? 'main h2' : 'main h1')
        .waitFor();
      if (view === 'apply-missing') {
        await page.getByRole('button', { name: 'Review', exact: true }).click();
        await page.getByRole('alert').waitFor();
      }
      await page.waitForTimeout(300);
      // The whole page in one window, so the phone's sticky bar sits at its end.
      const height = await page.evaluate(() => globalThis.document.documentElement.scrollHeight);
      await page.setViewportSize({ width, height: Math.max(height, 812) });
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(view, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        fullPage: true,
        path: join(out, `start-${view}-${width}-${scheme}.png`),
      });
      await page.close();
    }
  }
}
await browser.close();
server.close();
