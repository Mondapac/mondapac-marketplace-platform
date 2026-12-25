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
    '?tab=all&courier=zoom2u&costStatus=known&paidFrom=2026-11-24&paidTo=2026-12-23&adding',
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
// The report: whole-page shots, also at the tablet width for the overflow check.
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
  ['report-invoiced', '?report=invoiced', async () => {}],
  ['report-empty', '?report=empty', async () => {}],
  ['report-adding', '?report=adding', async () => {}],
  ['report-error', '?report=error', async () => {}],
  ['report-loading', '?report=loading', async () => {}],
];
// The courier invoices: the list, Add invoice (both steps) and the check page.
const button = (page, name) =>
  page.getByRole('button', { name, exact: true }).locator('visible=true').first();
const details = async (page) => {
  await page.getByLabel('Courier').selectOption('uber_direct');
  await page.getByLabel('Invoice number').fill('UD-2026-1183');
  await page.getByLabel('Invoice date').fill('2026-12-23');
  await page.getByLabel(/^Invoice total/).fill('1926.20');
  await page.locator('input[type=file]').setInputFiles({
    name: 'uber-direct-december.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('a,b'),
  });
  await page.getByText('uber-direct-december.csv').waitFor();
};
const columns = async (page) => {
  await details(page);
  await button(page, 'Match the columns').click();
  await page.getByLabel('Use Delivery ID as').selectOption('courierReference');
  await page.getByLabel('Use Total as').selectOption('amount');
  await page.getByLabel('Use Charge type as').selectOption('kind');
  await page.getByLabel('return trip').waitFor();
};
const lineShown = (page) =>
  page
    .getByText(/MP-7K3D-9QX\d+-1/)
    .locator('visible=true')
    .first()
    .waitFor();
const invoices = [
  [
    'invoices-list',
    '?invoices=list',
    (page) => page.getByText('DRV-0412').locator('visible=true').first().waitFor(),
  ],
  ['invoices-add', '?invoices=new', details],
  ['invoices-add-missing', '?invoices=new', (page) => button(page, 'Match the columns').click()],
  ['invoices-columns', '?invoices=new', columns],
  [
    'invoices-columns-refused',
    '?invoices=new',
    async (page) => {
      await columns(page);
      await page.getByLabel('return trip').selectOption('return');
      await button(page, 'Check invoice').click();
      await page.getByText(/Row 12/).waitFor();
    },
  ],
  ['invoices-check', '?invoices=check', lineShown],
  ['invoices-gst-some', '?invoices=check&check=gst-some', lineShown],
  ['invoices-gst-none', '?invoices=check&check=gst-none', lineShown],
  ['invoices-gst-known', '?invoices=check&check=gst-known', lineShown],
  ['invoices-gst-entered', '?invoices=check&check=gst-entered', lineShown],
  [
    'invoices-gst-dialog',
    '?invoices=check',
    async (page) => {
      await lineShown(page);
      await button(page, 'Enter GST').click();
      await button(page, 'Save GST').click();
    },
  ],
  [
    'invoices-gst-change',
    '?invoices=check&check=gst-entered',
    async (page) => {
      await lineShown(page);
      await button(page, 'Change GST').click();
    },
  ],
  ['invoices-check-mismatch', '?invoices=check&check=mismatch', lineShown],
  ['invoices-check-confirmed', '?invoices=check&check=confirmed', lineShown],
  ['invoices-check-stale', '?invoices=check&check=stale', lineShown],
  ['invoices-check-voided', '?invoices=check&check=voided', lineShown],
  [
    'invoices-confirm',
    '?invoices=check&check=ready',
    async (page) => {
      await lineShown(page);
      await button(page, 'Confirm').click();
    },
  ],
  [
    'invoices-void',
    '?invoices=check',
    async (page) => {
      await lineShown(page);
      await button(page, 'Void').click();
    },
  ],
  [
    'invoices-skipped',
    '?invoices=check',
    async (page) => {
      await lineShown(page);
      await page
        .getByRole('button', { name: /^Accept: MP-7K3D-9QX1/ })
        .locator('visible=true')
        .first()
        .click();
      await page.getByRole('dialog').waitFor();
    },
  ],
];
for (const [step, query, act] of [...steps, ...reports, ...invoices]) {
  const invoice = query.startsWith('?invoices');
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
      await page.getByRole('heading', { level: 1 }).first().waitFor();
      if (!report && !invoice && step !== 'costs-denied') {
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
        // An open dialog covers the viewport only.
        fullPage: (report || invoice) && (await page.getByRole('dialog').count()) === 0,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
