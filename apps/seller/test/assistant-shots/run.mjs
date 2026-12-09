import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// Screenshots of the seller assistant panel (seller assistant phase 0, PR 2), not part of CI:
// every state at desktop, tablet and phone widths, light and dark. From apps/seller:
//
//   VITE_PATH=<vite package> PLAYWRIGHT_PATH=<playwright> CHROME_PATH=<chrome> \
//     node test/assistant-shots/run.mjs <out-dir>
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
  const f = join(dist, p === '/' ? 'index.html' : p);
  if (!existsSync(f)) return void res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
}).listen(0);
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch({
  // The local server never goes through a proxy set for the machine.
  args: ['--no-proxy-server'],
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
});
const open = (page) => page.getByRole('button', { name: 'Assistant' }).click();
const scenarios = {
  closed: async () => undefined,
  available: open,
  conversation: async (page) => {
    await open(page);
    await page.getByRole('button', { name: "Why isn't my offer live yet?" }).click();
    await page.getByText('Open the offer to see the reason').waitFor();
  },
  'today-empty': open,
  'today-failed': open,
  'limit-reached': open,
  'not-in-plan': open,
  paused: open,
  failed: open,
};
for (const scheme of ['light', 'dark']) {
  for (const [name, act] of Object.entries(scenarios)) {
    for (const width of [1280, 700, 375]) {
      if (name === 'closed' && width === 700) continue;
      const ctx = await browser.newContext({
        viewport: { width, height: 800 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://127.0.0.1:${port}/?s=${name}`, { waitUntil: 'domcontentloaded' });
      await page.getByText('Offer 1 ·').waitFor();
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await act(page);
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`) });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
