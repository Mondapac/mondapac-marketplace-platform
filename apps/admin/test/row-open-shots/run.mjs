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
const harnesses = {
  products: join(here, '../product-tags-shots'),
  tags: join(here, '../lists-shots'),
};
for (const dir of Object.values(harnesses)) {
  execFileSync(
    'node',
    [join(vitePath, 'bin/vite.js'), 'build', '--config', join(dir, 'vite.config.mjs')],
    {
      stdio: 'inherit',
      env: process.env,
    },
  );
}
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const serve = (dist) =>
  createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    const f = join(dist, p === '/' || !extname(p) ? 'index.html' : p);
    if (!existsSync(f)) return void res.writeHead(404).end();
    res
      .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
      .end(readFileSync(f));
  }).listen(0);
const servers = {
  products: serve(join(harnesses.products, 'dist')),
  tags: serve(join(harnesses.tags, 'dist')),
};
const { chromium } = createRequire(process.env.PW_PATH ?? import.meta.url)('playwright');
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const views = [
  ['products', '?s=column', 'Sella basmati rice'],
  ['tags', '?list=tags', 'BBQ'],
];
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 375]) {
    for (const [name, query, text] of views) {
      const ctx = await browser.newContext({
        viewport: { width, height: 700 },
        colorScheme: scheme,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${servers[name].address().port}/${query}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByText(text, { exact: false }).first().waitFor();
      await page.waitForTimeout(300);
      const row = page.getByRole('row').filter({ hasText: text }).first();
      const shoot = (step) =>
        page.screenshot({ path: join(out, `${name}-${step}-${width}-${scheme}.png`) });
      await shoot('rest');
      if (width === 1280) {
        await row.locator('td').nth(2).hover();
        await shoot('hover');
      }
      if (name === 'products') {
        await page.getByRole('link', { name: /Sella basmati rice/ }).focus();
        await shoot('focus');
      }
      await ctx.close();
    }
  }
}
await browser.close();
for (const s of Object.values(servers)) s.close();
