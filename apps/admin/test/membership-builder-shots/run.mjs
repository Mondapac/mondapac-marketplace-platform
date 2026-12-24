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
const type = (page, label, value) => page.getByLabel(label, { exact: true }).first().fill(value);
const click = (page, role, name) => page.getByRole(role, { name, exact: true }).click();
/** Name, address, what to do before the picture, and whether the picture is of the window only. */
const views = [
  ['programs', 's=programs'],
  ['new-program', 's=programs', (page) => click(page, 'button', 'New program'), true],
  ['plans', 's=plans'],
  ['library', 's=library'],
  ['levels', 's=program'],
  ['level-drawer', 's=program', (page) => click(page, 'button', 'Edit Gold'), true],
  ['passes', 's=program&tab=passes'],
  ['pass-drawer', 's=program&tab=passes', (page) => click(page, 'button', 'Edit Gold, $99'), true],
  ['details', 's=plan&tab=details'],
  ['audience', 's=plan&tab=audience'],
  ['ways-in', 's=plan&tab=ways-in'],
  ['benefits', 's=plan&tab=benefits'],
  ['life-cycle', 's=plan&tab=life-cycle'],
  ['review', 's=plan&tab=review'],
  ['read-only', 's=plan-read&tab=benefits'],
  ['add-menu', 's=seller-plan&tab=benefits', (page) => click(page, 'button', 'Add benefit')],
  [
    'mistake',
    's=plan&tab=ways-in',
    async (page) => {
      await type(page, 'Months', '600');
      await click(page, 'button', 'Save draft');
    },
  ],
  [
    'stale',
    's=plan&tab=life-cycle',
    async (page) => {
      await type(page, 'Length in days', '120');
      await click(page, 'button', 'Save draft');
      await page.getByText('Someone else saved').waitFor();
    },
  ],
  [
    'publish',
    's=plan',
    async (page) => {
      await click(page, 'button', 'Publish');
      await page.getByText('Changes from version 3').waitFor();
    },
    true,
  ],
  [
    'publish-end',
    's=plan',
    async (page) => {
      await click(page, 'button', 'Publish');
      await page.getByLabel('Go back to version 3 later').check();
      await page.getByLabel('Reason').scrollIntoViewIfNeeded();
    },
    true,
  ],
  [
    'publish-blocked',
    's=plan&blocked=1',
    async (page) => {
      await click(page, 'button', 'Publish');
      await page.getByText('This cannot go live yet').waitFor();
    },
    true,
  ],
  [
    'versions',
    's=plan',
    async (page) => {
      await click(page, 'button', 'Versions');
      await page.getByText('Winter offer').waitFor();
    },
    true,
  ],
  [
    'compare',
    's=plan',
    async (page) => {
      await click(page, 'button', 'Versions');
      await click(page, 'button', 'Compare version 2');
      await page.getByText('Worse for members').waitFor();
    },
    true,
  ],
  ['schedule', 's=plan&schedule=1'],
  [
    'estimate',
    's=plan&tab=review',
    async (page) => {
      await type(page, 'Members on the plan', '100');
      await type(page, 'Orders a month, all together', '150');
      await type(page, 'Average order ($)', '100');
      await type(page, 'Cost of one delivery ($)', '12');
      await type(page, 'Commission (%)', '15');
      await click(page, 'button', 'Estimate');
      await page.getByText('Our share is below zero').waitFor();
    },
  ],
  ['program-on', 's=program', (page) => click(page, 'switch', 'Program is on'), true],
];
const only = process.env.ONLY?.split(',');
for (const scheme of ['light', 'dark']) {
  for (const width of [1180, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: 844 },
      colorScheme: scheme,
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    page.on('console', (message) => {
      if (['error', 'warning'].includes(message.type())) console.log(message.text());
    });
    for (const [name, query, act, windowOnly] of views) {
      if (only !== undefined && !only.includes(name)) continue;
      await page.goto(`http://localhost:${port}/?${query}`);
      await page.evaluate(
        (value) => globalThis.document.documentElement.setAttribute('data-theme', value),
        scheme,
      );
      await page.getByRole('heading', { level: 1 }).waitFor();
      await act?.(page);
      await page.waitForTimeout(250);
      const wide = await page.evaluate(
        () =>
          globalThis.document.documentElement.scrollWidth -
          globalThis.document.documentElement.clientWidth,
      );
      if (wide > 0) console.log(`${name} ${width}: the page is ${wide} px too wide`);
      await page.screenshot({
        path: join(out, `${name}-${width}-${scheme}.png`),
        fullPage: windowOnly !== true,
      });
    }
    await context.close();
  }
}
await browser.close();
server.close();
