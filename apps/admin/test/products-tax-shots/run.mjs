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
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const f = join(dist, p === '/' || !extname(p) ? 'index.html' : p);
  if (!existsSync(f)) return res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const { chromium } = createRequire(process.env.PW_PATH ?? import.meta.url)('playwright');
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const menu = async (page) => {
  for (const box of await page.getByRole('checkbox', { name: /^Select / }).all()) {
    if ((await box.isVisible()) && !(await box.isChecked())) await box.check();
  }
  await page.getByRole('button', { name: 'Bulk action' }).click();
};
const dialog = async (page, item) => {
  await menu(page);
  await page.getByRole('menuitem', { name: item }).click();
  await page.getByRole('dialog').waitFor();
};
const correct = async (page) => {
  await dialog(page, /^Correct tax/);
  await page.getByLabel(/^Reason/).fill('Plain food, checked with the ATO food guide.');
};
const summary = async (page) => {
  await correct(page);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByText('from Taxable to GST-free', { exact: false }).waitFor();
};
const shots = {
  correct: { act: correct },
  'correct-summary': { act: summary },
  'correct-progress': {
    act: async (page) => {
      await summary(page);
      await page.getByRole('button', { name: 'Correct tax', exact: true }).click();
      await page.getByText('1 of 3 products', { exact: false }).waitFor();
    },
  },
  list: { act: async () => undefined },
  filter: {
    query: '?link',
    act: (page) => page.getByRole('button', { name: 'Filter (1)' }).click(),
  },
  menu: { act: menu },
  all: {
    act: async (page) => {
      await menu(page);
      await page.getByRole('menuitem', { name: /^Select all/ }).click();
      await page.getByRole('button', { name: 'Bulk action' }).click();
    },
  },
  accept: { act: (page) => dialog(page, /^Accept tax difference/) },
  'accept-error': {
    act: async (page) => {
      await dialog(page, /^Accept tax difference/);
      await page.getByLabel(/^Reason/).fill('Sold as cosmetics, checked with the guide.');
      await page.getByRole('button', { name: 'Accept', exact: true }).click();
      await page.getByText('Another admin was changing', { exact: false }).waitFor();
    },
  },
  reopen: { act: (page) => dialog(page, /^End accepted tax difference/) },
};
const widths = (process.env.WIDTHS ?? '1280,375').split(',').map(Number);
for (const [name, { query = '', act }] of Object.entries(shots)) {
  if (process.env.ONLY && !process.env.ONLY.split(',').includes(name)) continue;
  for (const scheme of ['light', 'dark']) {
    for (const width of widths) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/${query}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByText('Rose water facial mist 200 ml', { exact: true }).first().waitFor();
      await page.waitForLoadState('networkidle');
      await act(page);
      await page.waitForTimeout(400);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`) });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
