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
const still = async () => undefined;
const toSection = async (page) =>
  page
    .getByRole('heading', { name: "Stores' own opening hours" })
    .evaluate((heading) => heading.scrollIntoView());
const save = (page) => page.getByRole('button', { name: 'Save changes' }).click();
// name, page, what to do first.
const views = [
  ['settings', 'settings', toSection],
  [
    'settings-wrong',
    'settings',
    async (page) => {
      await page.getByLabel('Extra minutes when busy').fill('45, 30');
      await page.getByLabel('Opening times per day').fill('5');
      // Leaving the field checks it.
      await page.getByLabel('Opening times per day').blur();
      await toSection(page);
    },
  ],
  [
    'settings-turn-on',
    'settings',
    async (page) => {
      await page.getByRole('switch', { name: "Orders follow each store's hours" }).click();
      await save(page);
      await page.getByRole('dialog').waitFor();
    },
  ],
  ['card-open', 'open', still],
  ['card-paused', 'paused', still],
  ['card-off', 'off', still],
  ['card-unreadable', 'unreadable', still],
];
const only = process.argv[3]?.split(',');
const page = await browser.newPage({ deviceScaleFactor: 1 });
const problems = [];
page.on('console', (message) => {
  if (message.type() === 'error') problems.push(message.text());
});
page.on('pageerror', (error) => problems.push(String(error)));
await page.clock.install({ time: new Date('2027-01-12T04:40:00Z') });
for (const [name, query, act] of views) {
  if (only !== undefined && !only.includes(name)) continue;
  for (const width of [1280, 768, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`http://localhost:${port}/?p=${query}`);
    await page.getByRole('heading').first().waitFor();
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
      await page.screenshot({
        path: join(out, `${name}-${width}-${scheme}.png`),
        fullPage: query !== 'settings',
      });
    }
  }
}
await browser.close();
server.close();
if (problems.length > 0) {
  console.error([...new Set(problems)].join('\n'));
  process.exitCode = 1;
}
