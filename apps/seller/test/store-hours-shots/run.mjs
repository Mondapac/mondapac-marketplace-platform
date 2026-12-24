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
const requireFrom = createRequire(import.meta.url);
const { chromium } = requireFrom(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch();
const press = (name) => async (page) => page.getByRole('button', { name }).first().click();
const still = async () => undefined;
async function closing(page) {
  await page.getByRole('button', { name: 'Close for days' }).click();
  await page.getByLabel('First day').fill('2026-12-31');
  await page.getByLabel('Last day').fill('2027-01-04');
  await page.getByText('MP-10482-A').waitFor();
}
async function refusedClosing(page) {
  await closing(page);
  await page.getByLabel(/^Message for buyers/).fill('Certified halal, back on Monday');
  await page.getByRole('checkbox', { name: /finish or reject/ }).check();
  await page.getByRole('button', { name: 'Close for 5 days' }).click();
  await page.getByRole('alert').waitFor();
}
async function unreadOrders(page) {
  await page.getByRole('button', { name: 'Close for days' }).click();
  await page.getByLabel('Last day').fill('2027-01-04');
  await page.getByRole('button', { name: 'Try again' }).waitFor();
}
// name, scenario, what to do first, whole page or the window only.
const views = [
  ['own', 'own', still, true],
  ['usual', 'usual', still, true],
  ['view-only', 'view', still, true],
  ['errors', 'errors', press('Add hours to Monday'), true],
  ['calendar', 'own', press('Add from calendar'), false],
  ['special-day', 'own', press(/^Edit Ramadan hours/), false],
  ['copy', 'own', press('Copy to other days'), false],
  ['closing', 'own', closing, false],
  ['closing-refused', 'own', refusedClosing, false],
  ['closing-unread', 'unread', unreadOrders, false],
  ['closed-now', 'now', still, true],
  ['remove', 'own', press(/^Remove Nowruz/), false],
];
const only = process.argv[3]?.split(',');
const page = await browser.newPage({ deviceScaleFactor: 1 });
const problems = [];
page.on('console', (message) => {
  if (message.type() === 'error') problems.push(message.text());
});
page.on('pageerror', (error) => problems.push(String(error)));
for (const [name, scenario, act, whole] of views) {
  if (only !== undefined && !only.includes(name)) continue;
  for (const width of [1280, 768, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`http://localhost:${port}/?s=${scenario}`);
    await page.getByText('Next 7 days').first().waitFor();
    await act(page);
    const wide = await page.evaluate(
      () =>
        globalThis.document.documentElement.scrollWidth -
        globalThis.document.documentElement.clientWidth,
    );
    if (wide > 0) problems.push(`${name} at ${width}: ${wide}px wider than the window`);
    for (const scheme of ['light', 'dark']) {
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.waitForTimeout(250);
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: whole });
    }
  }
}
await browser.close();
server.close();
if (problems.length > 0) {
  console.error([...new Set(problems)].join('\n'));
  process.exitCode = 1;
}
