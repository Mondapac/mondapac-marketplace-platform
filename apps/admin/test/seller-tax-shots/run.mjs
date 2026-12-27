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
  { stdio: 'inherit' },
);
const dist = join(here, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const f = join(dist, p === '/' ? 'index.html' : p);
  if (!existsSync(f)) return void res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
}).listen(0);
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
const button = (page, name) => page.getByRole('button', { name });
const PDF = { name: 'letter.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7') };
/** Fills the reason and one file of the open dialog. */
async function fill(page) {
  await page.getByLabel(/^Reason/).fill('The letter shows the date of the registration.');
  await page.locator('input[type="file"]').setInputFiles(PDF);
}
async function next(page) {
  await fill(page);
  await page.getByText('letter.pdf').waitFor();
  await button(page, 'Next').click();
}
async function open(page, name, early) {
  await button(page, name).first().click();
  if (!early) return;
  await page.getByRole('radio', { name: 'On an earlier date' }).check();
  await page.getByLabel('Start date').fill('2026-12-01');
}
/** Each case: the address and what is done before the picture. */
const cases = {
  differs: ['?v=differs', async () => {}],
  read: ['?v=differs&read', async () => {}],
  history: [
    '?v=history',
    async (page) => {
      await button(page, /^Latest ABN checks/).click();
      await button(page, /^Changes by admins/).click();
    },
  ],
  report: ['?v=report', async () => {}],
  'report-matched': ['?v=report-matched', async () => {}],
  'report-read': ['?v=report&read', async () => {}],
  'report-review': ['?v=report', (page) => button(page, 'Review report').click()],
  'report-turn-down': ['?v=report', (page) => button(page, 'Turn down').click()],
  none: ['?v=none', async () => {}],
  application: ['?v=application', async () => {}],
  'no-lookup': ['?v=no-lookup', async () => {}],
  closed: ['?v=closed', async () => {}],
  'closed-differs': ['?v=closed-differs', async () => {}],
  'closed-off': ['?v=closed-off', async () => {}],
  warning: ['?v=warning', async () => {}],
  failed: ['?v=failed', async () => {}],
  checked: ['?v=differs', (page) => button(page, 'Check ABN now').click()],
  change: ['?v=differs', (page) => open(page, 'Change status', true)],
  record: [
    '?v=none',
    async (page) => {
      await open(page, 'Record status');
      await button(page, 'Next').click();
    },
  ],
  correct: ['?v=history', (page) => open(page, /^Fix:/)],
  confirm: ['?v=application', (page) => open(page, 'Confirm with evidence')],
  scan: [
    '?v=differs&scan',
    async (page) => {
      await open(page, 'Change status');
      await fill(page);
      await page.getByText(/could not be scanned/).waitFor();
    },
  ],
  stale: [
    '?v=differs&stale',
    async (page) => {
      await open(page, 'Change status', true);
      await next(page);
      await button(page, 'Reload').waitFor();
    },
  ],
  effect: [
    '?v=differs',
    async (page) => {
      await open(page, 'Change status', true);
      await next(page);
      await page.getByTestId('tax-effect').waitFor();
    },
  ],
  code: [
    '?v=differs',
    async (page) => {
      await open(page, 'Change status', true);
      await next(page);
      await button(page, 'Save').click();
      await page.getByRole('dialog', { name: 'Confirm it is you' }).waitFor();
    },
  ],
};
const only = process.argv[3];
for (const [name, [query, act]] of Object.entries(cases)) {
  if (only !== undefined && only !== name) continue;
  for (const width of [1440, 390]) {
    for (const scheme of ['light', 'dark']) {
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
      await page.getByRole('heading', { name: 'GST' }).waitFor();
      await act(page);
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'overflow:', over);
      await page.screenshot({
        path: join(out, `gst-${name}-${width}-${scheme}.jpg`),
        type: 'jpeg',
        quality: 70,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
