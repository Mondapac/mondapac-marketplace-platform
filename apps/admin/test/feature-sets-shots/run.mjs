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
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)('playwright');
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME } : {},
);
const views = [
  ['feature-sets', '?view=sets', 'text:packaged-food'],
  ['add', '?view=sets', 'text:packaged-food'],
  ['add-error', '?view=sets', 'text:packaged-food'],
  ['attributes', '?view=attributes', 'text:Waiting for you'],
  ['edit', '?view=edit', 'text:Edit Packaged food'],
];
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 1024, 768, 375]) {
    for (const [name, query, region] of views) {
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
      await page.getByText(region.slice(5)).first().waitFor();
      if (name.startsWith('add')) {
        await page.getByRole('button', { name: 'Add attribute set' }).click();
        await page.getByLabel('Name in English').fill('Fresh poultry');
        await page.getByRole('radio', { name: /A copy of another set/ }).check();
        await page.getByRole('combobox', { name: /Attribute set to copy/ }).click();
        await page.getByRole('option', { name: /Packaged food/ }).click();
        await page.getByText(/^Copies/).waitFor();
        // Sent without the note: the dialog brings the field with the error into view.
        if (name === 'add-error')
          await page.getByRole('button', { name: 'Send for approval' }).click();
      }
      await page.waitForTimeout(500);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: true });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
