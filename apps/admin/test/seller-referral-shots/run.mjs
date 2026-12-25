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
  await page.getByLabel('Sales the new shop must reach (AUD)').fill('2000');
  await open('Publish changes')(page);
  await page.getByRole('dialog').getByText('Most this can cost').waitFor();
};
const wrong = async (page) => {
  await page.getByLabel('Sales the new shop must reach (AUD)').fill('abc');
  await page.getByLabel('Commission (%)').first().fill('40');
  await open('Publish changes')(page);
};
const both = (page) =>
  page
    .getByRole('switch', { name: /^Amount off commission/ })
    .first()
    .click();
const row =
  (then, nth = 0) =>
  async (page) => {
    await page
      .getByRole('button', { name: /^Open the referral/ })
      .nth(nth)
      .click();
    if (then !== undefined) await open(then)(page);
  };
// name, scenario, text that says it is drawn, what to do then, whole page or the window only.
const views = [
  ['rewards', 'rewards', 'Most this can cost', nothing, true],
  ['rewards-both', 'rewards', 'Most this can cost', both, true],
  ['rewards-first', 'first', 'Shows what a referral costs', nothing, true],
  ['rewards-ruling', 'ruling', 'Most this can cost', nothing, true],
  ['rewards-off', 'off', 'Seller referral is off', nothing, true],
  ['rewards-viewer', 'viewer', 'Version 3', nothing, true],
  ['rewards-errors', 'rewards', 'Most this can cost', wrong, true],
  ['publish', 'rewards', 'Most this can cost', publish, false],
  ['history', 'rewards', 'Most this can cost', open('History'), false],
  ['referrals', 'referrals', 'Goal missed', nothing, true],
  ['referrals-capped', 'capped', 'More than 200 shops', nothing, true],
  ['referrals-empty', 'empty', 'No referrals yet', nothing, true],
  ['review', 'review', 'Maybe the same owner', nothing, true],
  ['referral', 'review', 'Maybe the same owner', row(), false],
  ['referral-reached', 'referrals', 'Goal missed', row(undefined, 3), false],
  ['approve', 'review', 'Maybe the same owner', row('Approve…'), false],
  ['close', 'review', 'Maybe the same owner', row('Close…'), false],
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
