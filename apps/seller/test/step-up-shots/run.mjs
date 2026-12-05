import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// Screenshots of the seller panel's two-step code dialog (the one the admin panel uses), not part
// of CI: the payout account's dialog (app code, backup code, wrong code, lock-out) and the
// Security page's turn-off step. From apps/seller:
//   VITE_PATH=<vite package> PLAYWRIGHT_PATH=<playwright> CHROME_PATH=<chrome> \
//     node test/step-up-shots/run.mjs <out-dir>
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
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
});

const scenarios = {
  'payout-app': async (page) => {
    await page.getByRole('button', { name: 'Connect payout account' }).click();
    await page.getByRole('textbox', { name: 'Digit 1 of 6' }).fill('4');
    await page.getByRole('textbox', { name: 'Digit 2 of 6' }).fill('2');
  },
  'payout-backup': async (page) => {
    await page.getByRole('button', { name: 'Connect payout account' }).click();
    await page.getByRole('button', { name: 'Use a backup code instead' }).click();
  },
  'payout-wrong': async (page) => {
    await page.getByRole('button', { name: 'Connect payout account' }).click();
    for (const [i, d] of [...'111111'].entries())
      await page.getByRole('textbox', { name: `Digit ${i + 1} of 6` }).fill(d);
    await page.getByText('That code is not right').waitFor();
  },
  'payout-locked': async (page) => {
    await page.getByRole('button', { name: 'Connect payout account' }).click();
    for (const [i, d] of [...'999999'].entries())
      await page.getByRole('textbox', { name: `Digit ${i + 1} of 6` }).fill(d);
    await page.getByText('Too many wrong codes').waitFor();
  },
  'security-turn-off': async (page) => {
    await page.getByRole('button', { name: 'Turn off' }).click();
  },
};
for (const scheme of ['light', 'dark']) {
  for (const [name, act] of Object.entries(scenarios)) {
    for (const width of [1280, 375]) {
      const ctx = await browser.newContext({
        viewport: { width, height: 800 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      const q = name.startsWith('security') ? '?page=security' : '';
      await page.goto(`http://localhost:${port}/${q}`);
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
