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
  {
    stdio: 'inherit',
    env: process.env,
  },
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
const only = process.env.STEPS ? process.env.STEPS.split(',') : null;
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 375]) {
    for (const step of [
      'list',
      'add',
      'list-rtl',
      'no-states',
      'scope',
      'scope-remove',
      'panel',
      'panel-rtl',
      'panel-ready',
      'empty',
      'page',
      'sign-off',
      'names-reviewed',
      'ready',
      'publish',
      'turn-off-312',
      'turn-off-unknown',
      'turn-off-0',
      'error',
    ]) {
      if (only && !only.includes(step)) continue;
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 2,
      });
      const page = await ctx.newPage();
      const view =
        {
          add: 'list',
          'list-rtl': 'list',
          scope: 'list',
          'scope-remove': 'list',
          'panel-rtl': 'panel',
          'sign-off': 'page',
          'names-reviewed': 'page',
          publish: 'ready',
        }[step] ?? step;
      const buyers = { 'turn-off-312': '312', 'turn-off-unknown': 'fail', 'turn-off-0': '0' }[step];
      await page.goto(
        buyers
          ? `http://127.0.0.1:${port}/?state=published&buyers=${buyers}`
          : `http://127.0.0.1:${port}/?state=${view}`,
      );
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      if (step === 'empty') await page.getByText('Only English is published').waitFor();
      else if (step === 'error') await page.getByText('could not be loaded').waitFor();
      else await page.getByRole('heading', { level: 1 }).waitFor();
      // English in a right-to-left page: the layout only, as no panel text is translated here.
      if (step.endsWith('-rtl')) {
        await page.evaluate(() => globalThis.document.documentElement.setAttribute('dir', 'rtl'));
      }
      if (step === 'scope') {
        await page.getByRole('button', { name: 'Add translator' }).click();
        await page.waitForTimeout(300);
      }
      if (step === 'scope-remove') {
        await page.getByRole('button', { name: /^Actions for/ }).click();
        await page.getByRole('menuitem', { name: 'Remove limit' }).click();
        await page.waitForTimeout(300);
      }
      if (step === 'add') {
        await page.getByRole('button', { name: 'Add language' }).click();
        await page.waitForTimeout(300);
      }
      if (step === 'sign-off') {
        await page.getByRole('button', { name: 'Add sign-off' }).click();
        await page.waitForTimeout(300);
      }
      if (step === 'names-reviewed') {
        await page.getByRole('button', { name: 'Mark as reviewed: Categories' }).click();
        await page.waitForTimeout(300);
      }
      if (step === 'publish') {
        await page.getByRole('button', { name: 'Publish' }).click();
        await page.waitForTimeout(300);
      }
      if (buyers) {
        await page.getByRole('button', { name: 'More actions' }).click();
        await page.getByRole('menuitem', { name: 'Turn off' }).click();
        await page.getByText(/buyer|counted/).waitFor();
      }
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(step, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `${step}-${width}-${scheme}.png`),
        fullPage:
          !['add', 'scope', 'scope-remove', 'sign-off', 'names-reviewed', 'publish'].includes(
            step,
          ) && !buyers,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
