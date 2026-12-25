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
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const still = async () => undefined;
const press = (name) => (page) => page.getByRole('button', { name }).first().click();
const open = async (page) => {
  await press('New group…')(page);
  await page.getByLabel('Name', { exact: true }).fill('Loyal in Logan');
};
const byConditions = async (page) => {
  await open(page);
  await page.getByRole('radio', { name: /By conditions/ }).check();
  await page.getByLabel('Start from').selectOption('loyal');
  await page.getByRole('switch', { name: 'Delivery area' }).click();
  await page.getByRole('button', { name: 'Create group' }).click();
  await page.getByText('Choose at least one.').waitFor();
};
const noneOn = async (page) => {
  await open(page);
  await page.getByRole('radio', { name: /By conditions/ }).check();
  await page.getByRole('button', { name: 'Create group' }).click();
  await page.getByText('Turn on at least one condition.').waitFor();
};
const start = async (page) => {
  await open(page);
  await page.getByRole('radio', { name: /By conditions/ }).check();
  await page.getByLabel('Start from').selectOption('bought-once');
  await page.getByText(/128 customers meet/).waitFor();
};
const edit = async (page) => {
  await press('Edit…')(page);
  await page.getByText(/128 customers meet/).waitFor();
  await page.getByLabel('In the last (days)', { exact: true }).fill('60');
  await page.getByText(/uses this group/).waitFor();
};
// name, scenario, text that says it is drawn, what to do then, whole page or the window only.
const views = [
  ['list', 'list', 'Newcomers', still, true],
  ['new', 'list', 'Newcomers', open, false],
  ['new-count', 'list', 'Newcomers', start, false],
  ['new-errors', 'list', 'Newcomers', byConditions, false],
  ['new-none-on', 'list', 'Newcomers', noneOn, false],
  ['page', 'page', /to: Logan, Brisbane South/, still, true],
  ['edit', 'page', /to: Logan, Brisbane South/, edit, false],
];
const only = process.argv[3]?.split(',');
const page = await browser.newPage({ deviceScaleFactor: 1 });
const problems = [];
page.on('console', (message) => {
  // The members list below the group is not mocked: its 404 answers are expected.
  if (message.type() === 'error' && !message.text().includes('404')) problems.push(message.text());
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
