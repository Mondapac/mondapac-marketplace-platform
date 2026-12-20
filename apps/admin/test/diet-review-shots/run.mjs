import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Screenshots of the Diet review page (diet and allergen DA3) at 375, 768 and 1280 px, light and
// dark. Usage: VITE_PATH=<vite package folder> PLAYWRIGHT_PATH=<playwright> node run.mjs [out]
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
const { chromium } = process.env.PLAYWRIGHT_PATH
  ? requireFrom(process.env.PLAYWRIGHT_PATH)
  : requireFrom('playwright');
const browser = await chromium.launch();
const openRow = async (page) => {
  await page.getByRole('button', { name: 'Review Brown rice crackers 150 g' }).click();
  await page.getByText('Food facts under review').waitFor();
  await page.waitForTimeout(300);
};
const steps = {
  list: async () => undefined,
  empty: async () => undefined,
  drawer: openRow,
  reject: async (page) => {
    await openRow(page);
    await page.getByRole('button', { name: 'Reject…' }).click();
    await page.getByRole('heading', { name: 'Reject these food facts?' }).waitFor();
    await page.waitForTimeout(200);
  },
  decided: async (page) => {
    await page.getByText('All', { exact: true }).first().click();
    await page.getByRole('button', { name: 'Review Lentil chips 100 g' }).click();
    await page.getByText('Food facts under review').waitFor();
    await page.waitForTimeout(300);
  },
  viewonly: openRow,
  bulk: async (page) => {
    for (const name of ['Brown rice crackers 150 g', 'Oat milk 1 L']) {
      await page.getByRole('checkbox', { name: `Select ${name}` }).click();
    }
    await page.getByRole('button', { name: 'Actions', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Approve ticked…' }).click();
    await page.getByRole('dialog').waitFor();
    await page.waitForTimeout(200);
  },
};
const only = process.env.ONLY;
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 768, 375]) {
    for (const [name, step] of Object.entries(steps)) {
      if (only && name !== only) continue;
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(
        `http://localhost:${port}/${name === 'empty' ? '?state=empty' : name === 'viewonly' ? '?viewonly=1' : ''}`,
      );
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByRole('heading', { name: 'Diet reviews', exact: true }).first().waitFor();
      await page.waitForTimeout(500);
      try {
        await step(page);
      } catch (error) {
        console.log('step failed', name, width, scheme, String(error).slice(0, 200));
      }
      await page.screenshot({ path: join(out, `diet-review-${name}-${width}-${scheme}.png`) });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
