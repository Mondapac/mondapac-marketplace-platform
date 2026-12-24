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
const { chromium } = createRequire(process.env.PW_PATH ?? import.meta.url)('playwright');
const browser = await chromium.launch();
// [step, query to open, what to do after it has loaded]
const steps = [
  ['opens-on-cost-over-cap', '', async () => {}],
  ['all', '?tab=all', async () => {}],
  ['costs-not-available', '?tab=all&costs=off', async () => {}],
  ['loss', '?tab=loss&sort=result&direction=asc', async () => {}],
  ['costs-denied', '?tab=loss&costs=off', async () => {}],
  [
    'from-report',
    '?tab=all&courier=zoom2u&costStatus=estimate&paidFrom=2026-11-24&paidTo=2026-12-23&adding',
    async () => {},
  ],
  [
    'filter',
    '?tab=all&state=QLD&paidFrom=2026-11-24&paidTo=2026-12-23',
    async (page) => {
      await page.getByRole('button', { name: /^Filter/ }).click();
      await page.getByRole('dialog', { name: 'Filter' }).waitFor();
    },
  ],
];
// The Report tab: whole-page shots, also at the tablet width for the overflow check.
const table = async (page) => {
  await page.getByRole('button', { name: 'View as table' }).click();
};
const stores = async (page) => {
  await page.getByRole('radio', { name: 'Store' }).click();
};
const hover = async (page) => {
  const box = await page.getByRole('img', { name: /Buyers paid and courier cost/ }).boundingBox();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
};
const reports = [
  ['report', '?report=full', hover],
  ['report-table-and-stores', '?report=full', async (page) => (await table(page), stores(page))],
  ['report-empty', '?report=empty', async () => {}],
  ['report-adding', '?report=adding', async () => {}],
  ['report-error', '?report=error', async () => {}],
  ['report-loading', '?report=loading', async () => {}],
];
for (const [step, query, act] of [...steps, ...reports]) {
  const report = query.startsWith('?report');
  if (process.env.ONLY && !step.startsWith(process.env.ONLY)) continue;
  for (const scheme of ['light', 'dark']) {
    for (const width of step === 'report' ? [1280, 768, 375] : [1280, 375]) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/${query}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByRole('heading', { name: 'Delivery costs' }).waitFor();
      if (!report && step !== 'costs-denied') {
        await page
          .getByText(/MP-7K3D-9Q\d+-1/)
          .locator('visible=true')
          .first()
          .waitFor();
      }
      await act(page);
      await page.waitForTimeout(report ? 500 : 300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(step, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `delivery-costs-${step}-${width}-${scheme}.png`),
        fullPage: report,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
