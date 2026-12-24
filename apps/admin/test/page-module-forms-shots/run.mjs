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
  if (!existsSync(f)) return res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
}).listen(0);
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME } : {},
);
// A picture the browser can decode: a 1000 x 1250 PNG of one colour.
const png = Buffer.from(process.env.SAMPLE_PNG_BASE64 ?? '', 'base64');
const pick = (name) => async (p) => {
  await p
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: 'tile.png', mimeType: 'image/png', buffer: png });
  if (name === null) await p.waitForTimeout(1500);
  else await p.getByText(name).first().waitFor();
};
const shots = [
  ['banner', '#banner', (p) => p.getByText('Upload a picture').first().waitFor()],
  ['tiles', '#tiles', (p) => p.getByText('Upload a picture').first().waitFor()],
  ['text-block', '#text-block', (p) => p.getByLabel('Text alignment').waitFor()],
  ['faq', '#faq', (p) => p.getByLabel('Columns').waitFor()],
  ['plan-cards', '#plan-cards', (p) => p.getByLabel('Recommended plan').waitFor()],
  ['plan-comparison', '#plan-comparison', (p) => p.getByLabel('Seller assistant').waitFor()],
  ['my-membership', '#my-membership', (p) => p.getByLabel('Program').waitFor()],
  ['plan-calculator', '#plan-calculator', (p) => p.getByLabel('Program').waitFor()],
  ['tiles-uploaded', '#tiles-ok', pick(null)],
  ['tiles-upload-error', '#tiles-fail', pick('px wide')],
];
// ONLY=plan-cards,faq takes just those; THEME=dark the dark theme.
const only = process.env.ONLY?.split(',');
const wanted = shots.filter(([name]) => only?.includes(name) ?? true);
for (const width of [1280, 375]) {
  for (const [name, hash, ready] of wanted) {
    const ctx = await browser.newContext({
      viewport: { width, height: 900 },
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/${hash}`);
    await ready(page);
    if (process.env.THEME === 'dark') {
      await page.evaluate(() => {
        globalThis.document.documentElement.dataset.theme = 'dark';
      });
    }
    await page.waitForTimeout(250);
    const over = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    );
    console.log(name, width, 'horizontal overflow:', over);
    await page.screenshot({ path: join(out, `${name}-${width}.png`), fullPage: true });
    await ctx.close();
  }
}
await browser.close();
server.close();
