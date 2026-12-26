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
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 375]) {
    for (const step of ['list', 'filter', 'test', 'reset', 'return-all', 'empty']) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://127.0.0.1:${port}/?state=${step === 'empty' ? 'empty' : 'list'}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      if (step === 'empty') await page.getByText('No emails here').waitFor();
      else await page.getByText('Order on its way').first().waitFor();
      if (step === 'filter')
        await page
          .getByRole('button', { name: /^Filter/ })
          .first()
          .click();
      if (step === 'test' || step === 'reset') {
        await page.getByRole('button', { name: 'Actions for Order on its way' }).click();
        const item = step === 'test' ? 'Send me a test…' : 'Reset to default…';
        await page.getByRole('menuitem', { name: item }).click();
      }
      if (step === 'return-all') {
        await page.getByRole('button', { name: 'More actions' }).click();
        await page.getByRole('menuitem', { name: 'Return all emails to default…' }).click();
        await page.getByText('2 edited emails go back').waitFor();
      }
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(step, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `${step}-${width}-${scheme}.png`),
        fullPage: step === 'list' || step === 'empty',
      });
      await ctx.close();
    }
  }
}
/** The steps of an email that can be published. */
const ready = ['publish', 'history', 'restore'];
// The editor of one email, beside its preview and with the preview in a window.
for (const scheme of ['light', 'dark']) {
  for (const width of [1440, 375]) {
    for (const step of [
      'edit',
      'problem',
      'conflict',
      'preview',
      'locked',
      'publish',
      'history',
      'restore',
    ]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.goto(
        `http://127.0.0.1:${port}/?email=${step === 'locked' ? 'locked' : ready.includes(step) ? 'ready' : 'shipped'}`,
      );
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      if (step === 'problem') {
        await page.getByRole('textbox', { name: 'Subject' }).fill('See www.example.com');
        await page.waitForTimeout(900);
      }
      if (step === 'conflict') {
        await page.getByRole('textbox', { name: 'Heading' }).fill('Your parcel is moving');
        await page.getByRole('button', { name: 'Save draft' }).click();
        await page.getByRole('button', { name: 'Compare' }).click();
      }
      if (step === 'publish') await page.getByRole('button', { name: 'Publish' }).click();
      if (step === 'history' || step === 'restore') {
        if (width === 375) await page.getByRole('button', { name: 'More actions' }).click();
        await page.getByRole(width === 375 ? 'menuitem' : 'button', { name: 'History' }).click();
        await page.getByText('Sent now').waitFor();
      }
      if (step === 'restore') {
        await page.getByRole('button', { name: /Version 1/ }).click();
        await page.getByRole('button', { name: 'Restore version 1…' }).click();
      }
      if (step === 'preview' && width === 375) {
        await page.getByRole('button', { name: 'Preview' }).click();
      }
      if (step === 'preview') await page.getByRole('radio', { name: 'Dark' }).click();
      await page.waitForTimeout(400);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(step, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `email-${step}-${width}-${scheme}.png`),
        fullPage: !['preview', ...ready].includes(step),
      });
      await page.close();
    }
  }
}
await browser.close();
server.close();
