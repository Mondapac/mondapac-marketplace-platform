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
    for (const step of process.env.STEPS?.split(',') ?? [
      'list',
      'empty',
      'reviewed',
      'download',
      'file-ai',
      'file-ai-saved',
      'file-person',
      'file-clean',
    ]) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 2,
      });
      const page = await ctx.newPage();
      await page.goto(`http://127.0.0.1:${port}/?state=${step.replace('-saved', '')}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      if (step === 'list') await page.getByText('Pay {amount}').first().waitFor();
      else if (step === 'reviewed') {
        await page
          .getByRole('button', { name: /Actions for By placing/ })
          .first()
          .click();
        await page.getByRole('menuitem', { name: 'Mark as reviewed…' }).click();
        await page.getByRole('dialog').waitFor();
      } else if (step === 'download') {
        await page.getByRole('button', { name: 'Translator file' }).first().click();
        await page.getByRole('menuitem', { name: /Download translator file/ }).click();
        await page.getByRole('switch').waitFor();
      } else await page.getByRole('heading', { level: 1 }).waitFor();
      if (step.startsWith('file-')) {
        await page.locator('input[type="file"]').setInputFiles({
          name: 'site-drafts-fa-2026-12-26-v3.xlsx',
          mimeType: 'application/octet-stream',
          buffer: Buffer.from('xlsx'),
        });
        const save = page.getByRole('button', { name: /^Save [0-9,]+ texts/ });
        await save.waitFor();
        if (step.endsWith('-saved')) {
          await save.click();
          await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
          await page.getByRole('link', { name: 'Open Translations' }).waitFor();
        }
      }
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(step, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `${step}-${width}-${scheme}.png`),
        fullPage: true,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
