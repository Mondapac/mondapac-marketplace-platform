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
async function openSave(page, radio) {
  await page.getByRole('radio', { name: radio }).check();
  await button(page, 'Save…').click();
}
async function save(page) {
  await page.getByLabel(/^Reason/).fill('Filled bread is taxed since the last ruling.');
  await button(page, 'Save with a two-step code').click();
}
async function openMove(page) {
  await button(page, 'More actions for Flatbread').click();
  await page.getByRole('menuitem', { name: /Move to another parent/ }).click();
  await page.getByRole('radio', { name: 'Filled breads' }).check();
  await page.getByTestId('restructure-tax').waitFor();
  await page.waitForTimeout(300);
  await page
    .getByTestId('restructure-tax')
    .evaluate((element) => element.scrollIntoView({ block: 'center' }));
}
/** Each case: the address and what is done before the picture. */
const cases = {
  parent: ['?n=2', async () => {}],
  choice: ['?n=2', (page) => page.getByRole('radio', { name: 'Taxable' }).check()],
  department: ['?n=1', async () => {}],
  read: ['?n=2&read', async () => {}],
  history: ['?n=2', (page) => button(page, 'Show history (2)').click()],
  'load-error': ['?n=2&fail', async () => {}],
  save: ['?n=2', (page) => openSave(page, 'Taxable')],
  'save-seller': ['?n=2', (page) => openSave(page, 'Seller must choose')],
  'reason-error': [
    '?n=2',
    async (page) => {
      await openSave(page, 'Taxable');
      await button(page, 'Save with a two-step code').click();
    },
  ],
  code: [
    '?n=2',
    async (page) => {
      await openSave(page, 'Taxable');
      await save(page);
      await page.getByRole('dialog', { name: 'Confirm it is you' }).waitFor();
    },
  ],
  saved: [
    '?n=2&proved',
    async (page) => {
      await openSave(page, 'Taxable');
      await save(page);
      await page.getByText('Tax choice saved.').waitFor();
    },
  ],
  move: ['?n=3', openMove],
  'move-forbidden': ['?n=3&read', openMove],
};
const only = process.argv[3];
for (const [name, [query, act]] of Object.entries(cases)) {
  if (only !== undefined && only !== name) continue;
  for (const width of [1280, 390]) {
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
      await page
        .getByRole(name === 'load-error' ? 'button' : 'radio', {
          name: name === 'load-error' ? 'Try again' : 'GST-free',
        })
        .first()
        .waitFor();
      await act(page);
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'overflow:', over);
      await page.screenshot({
        path: join(out, `tax-${name}-${width}-${scheme}.jpg`),
        type: 'jpeg',
        quality: 70,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
