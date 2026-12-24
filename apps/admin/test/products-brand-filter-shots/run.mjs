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
const logo =
  '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><circle cx="64" cy="64" r="56" fill="#1f7a4d"/></svg>';
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.includes('/images/')) {
    return res.writeHead(200, { 'content-type': 'image/svg+xml' }).end(logo);
  }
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
const openBrand = async (page, trigger) => {
  await page.getByRole('button', { name: trigger, exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Filter' });
  if (trigger === 'Filter') await panel.getByLabel('Field').selectOption('brand');
  await panel.getByRole('combobox', { name: 'Value' }).click();
  await page.getByRole('option', { name: 'No brand typed' }).waitFor();
};
const shots = {
  filter: { ready: 'Plain flour 2 kg', act: (page) => openBrand(page, 'Filter') },
  typed: {
    shot: 'filter',
    ready: 'Plain flour 2 kg',
    act: async (page) => {
      await openBrand(page, 'Filter');
      await page.getByRole('combobox', { name: 'Search brands by name' }).fill('al no');
      await page.getByText('Cedar Kitchen').waitFor({ state: 'detached' });
    },
  },
  picked: {
    shot: 'filter',
    ready: 'Plain flour 2 kg',
    act: async (page) => {
      await openBrand(page, 'Filter');
      await page.getByRole('option', { name: /Al Noor Foods/ }).click();
    },
  },
  name: { ready: 'Plain flour 2 kg', act: (page) => openBrand(page, 'Filter (1)') },
  unlinked: {
    ready: 'baraka date',
    act: (page) => page.getByRole('button', { name: 'Actions for baraka date' }).click(),
  },
};
const widths = (process.env.WIDTHS ?? '1280,375').split(',').map(Number);
for (const [name, { shot, ready, act }] of Object.entries(shots)) {
  if (process.env.ONLY && process.env.ONLY !== name) continue;
  for (const scheme of ['light', 'dark']) {
    for (const width of widths) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/?shot=${shot ?? name}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByText(ready, { exact: true }).first().waitFor();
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
