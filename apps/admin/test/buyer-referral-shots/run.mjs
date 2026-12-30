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
const dist = process.env.SHOTS_DIST ?? join(here, 'dist');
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
const browser = await chromium.launch(
  process.env.CHROME_PATH === undefined ? {} : { executablePath: process.env.CHROME_PATH },
);
const nothing = async () => undefined;
const open = (name, item) => async (page) => {
  await page.getByRole('button', { name, exact: true }).first().click();
  if (item !== undefined) await page.getByRole('menuitem', { name: item }).click();
};
const publish = async (page) => {
  await page.getByLabel('Budget a month (AUD)').fill('800');
  await open('Publish changes')(page);
  await page.getByRole('dialog').getByText('Most this can cost').waitFor();
};
const wrong = async (page) => {
  await page.getByLabel('Budget a month (AUD)').fill('5');
  await page.getByLabel('Days to place it').fill('90');
  await open('Publish changes')(page);
};
const stop = (page) => page.getByRole('switch', { name: /^New invites/ }).click();
const row = (then) => async (page) => {
  await page
    .getByRole('button', { name: /^Open referral/ })
    .first()
    .click();
  if (then !== undefined) await open(then)(page);
};
// name, scenario, text that says it is drawn, what to do then, whole page or the window only.
const views = [
  ['rewards', 'rewards', 'First-order discount of the friend', nothing, true],
  ['rewards-first', 'first', 'Shows what a friend costs', nothing, true],
  ['rewards-ruling', 'ruling', 'First-order discount of the friend', nothing, true],
  ['rewards-viewer', 'viewer', 'Version 3', nothing, true],
  ['rewards-api-problems', 'problems', 'has no budget or uses left', nothing, true],
  ['rewards-errors', 'rewards', 'First-order discount of the friend', wrong, true],
  ['publish', 'rewards', 'First-order discount of the friend', publish, false],
  ['stop', 'rewards', 'First-order discount of the friend', stop, false],
  ['history', 'rewards', 'First-order discount of the friend', open('History'), false],
  ['referrals', 'referrals', 'Same payment card', nothing, true],
  ['referrals-empty', 'empty', 'No referrals yet', nothing, true],
  ['review', 'review', 'Same address', nothing, true],
  ['referral', 'review', 'Same address', row(), false],
  ['approve', 'review', 'Same address', row('Approve…'), false],
  ['refuse', 'review', 'Same address', row('Refuse…'), false],
  ['refused', 'refused', 'Same payment card', row(), false],
  ['reopen', 'refused', 'Same payment card', row('Open again…'), false],
  ['reopened', 'reopened', 'Opened again', row(), false],
];
const only = process.argv[3]?.split(',');
const page = await browser.newPage({ deviceScaleFactor: 1 });
const problems = [];
page.on('console', (message) => {
  if (message.type() === 'error') problems.push(message.text());
});
page.on('pageerror', (error) => problems.push(String(error)));
for (const [name, scenario, ready, act, whole] of views) {
  if (only !== undefined && !only.includes(name)) continue;
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`http://localhost:${port}/?s=${scenario}`);
    await page.getByText(ready).first().waitFor();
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
