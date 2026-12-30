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
const press = (name) => (page) => page.getByRole('button', { name, exact: true }).first().click();
const edit = async (page) => {
  await page.getByLabel('Gold, Any amount').fill('1.5');
  await press('Review and publish')(page);
  await page.getByRole('dialog').getByText('You will be asked for a two-step code.').waitFor();
};
const wrong = async (page) => {
  await page.getByLabel('Gold, Any amount').fill('11');
  await press('Add an amount range')(page);
  await press('Review and publish')(page);
};
const smaller = async (page) => {
  await page.getByLabel('Points: Different stores in one month').fill('80');
  await press('Review and publish')(page);
  await page.getByRole('dialog').getByText('You will be asked for a two-step code.').waitFor();
};
const wrongWays = async (page) => {
  await page.getByLabel('Points: First order').fill('500');
  await page.getByLabel('Stores: Different stores in one month').fill('1');
  await page.getByLabel('Points budget for all buyers a month').fill('');
  await press('Review and publish')(page);
};
const correct = (points) => async (page) => {
  await press('Correct points…')(page);
  await page.getByRole('textbox', { name: 'Points' }).fill(points);
  await page.getByLabel('Reason').selectOption('SERVICE_PROBLEM');
  await page.getByLabel('Note for the admins').fill('The order came two days late.');
};
// name, scenario, text that says it is drawn, what to do then, whole page or the window only.
const views = [
  ['shop-price', 'earning', 'Extra points from shops', press('Change the price'), false],
  ['earning', 'earning', 'The points give back', nothing, true],
  ['earning-first', 'first', 'Add a reward that gives money', nothing, true],
  ['earning-errors', 'earning', 'The points give back', wrong, true],
  ['rewards', 'rewards', 'The points give back', nothing, true],
  ['rewards-empty', 'first-rewards', 'No rewards yet', nothing, true],
  ['reward-new', 'rewards', 'The points give back', press('Add a reward'), false],
  ['reward-plan', 'rewards', 'The points give back', press('Edit 1 month of Gold'), false],
  ['publish-better', 'earning', 'The points give back', edit, false],
  ['publish-worse', 'worse', 'The points give back', edit, false],
  ['publish-smaller', 'smaller', 'The points give back', smaller, false],
  ['ways-errors', 'earning', 'The points give back', wrongWays, true],
  ['publish-refused', 'refused', 'The points give back', edit, false],
  ['scheduled', 'scheduled', 'A change starts on', nothing, true],
  ['cancel', 'scheduled', 'A change starts on', press('Cancel this change'), false],
  ['history', 'earning', 'The points give back', press('History'), false],
  ['name', 'earning', 'The points give back', press('Change the name'), false],
  ['limits', 'earning', 'Limits of the points program', nothing, true],
  ['viewer', 'viewer', 'In force now', nothing, true],
  ['members', 'members', 'Omar Haddad', nothing, true],
  ['members-filter', 'members', 'Omar Haddad', press('Filter'), false],
  ['members-empty', 'members-empty', 'No members yet', nothing, true],
  ['member', 'member', 'Used for a coupon', nothing, true],
  ['member-correct', 'member', 'Used for a coupon', correct('150'), false],
  ['member-second', 'member', 'Used for a coupon', correct('900'), false],
  ['report', 'report', 'Points by month', nothing, true],
  ['report-new', 'report-new', 'Points by month', nothing, true],
  ['customers', 'customers', 'Omar Haddad', nothing, true],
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
  for (const width of [1280, 768, 375]) {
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
