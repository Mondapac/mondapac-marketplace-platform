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
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
// step: [state, button to press (or null), what to wait for]
const steps = {
  list: ['list', null, 'bullshit'],
  empty: ['empty', null, 'No blocked words here'],
  add: ['list', 'Add words', 'Add English words'],
  categories: ['list', 'Categories', 'Edit'],
  test: ['list', 'Test a text', 'Test a text'],
  scan: ['list', 'Scan existing content', 'Start scan'],
  import: ['list', 'More actions', 'Import English words'],
  edit: ['list', 'Categories', 'English name'],
};
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 375]) {
    for (const [name, [state, button, waitFor]] of Object.entries(steps)) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://127.0.0.1:${port}/?state=${state}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page
        .getByText(button === null ? waitFor : 'bullshit', { exact: false })
        .first()
        .waitFor();
      if (button !== null) {
        await page.getByRole('button', { name: button, exact: true }).first().click();
        if (name === 'import') await page.getByRole('menuitem', { name: 'Import XLSX…' }).click();
        if (name === 'edit')
          await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
        await page.getByText(waitFor, { exact: false }).first().waitFor();
        await page.waitForTimeout(300);
        if (name === 'scan') {
          await page.getByRole('button', { name: 'Start scan', exact: true }).click();
          await page.getByText('Scan finished', { exact: false }).waitFor();
        }
        if (name === 'test') {
          await page.getByRole('textbox').first().fill('This is a shitty product');
          await page.getByRole('button', { name: 'Test', exact: true }).click();
          await page.getByText('Held for a person').waitFor();
        }
      }
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `${name}-${width}-${scheme}.png`),
        fullPage: !button,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
