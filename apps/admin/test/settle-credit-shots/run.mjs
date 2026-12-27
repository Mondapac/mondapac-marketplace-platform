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
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();

const open = async (page) => {
  await page.getByRole('button', { name: "Delete this buyer's account" }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Support ticket').fill('SUP-1042');
  await dialog.getByLabel('Reason').fill('Buyer asked in the ticket');
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Delete account' }).click();
  await page.getByRole('button', { name: 'Settle store credit…' }).waitFor();
};
const settle = async (page) => {
  await open(page);
  await page.getByRole('button', { name: 'Settle store credit…' }).click();
  await page.getByText(/^Promotional credit/).waitFor();
};
const send = async (page) => {
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: /^Settle \$/ }).click();
  await page.getByRole('dialog').getByRole('alert').waitFor();
};
const decide = async (page, name) => {
  await page.getByRole('button', { name: /^Actions for .*Sara/ }).click();
  await page.getByRole('menuitem', { name }).click();
  await page.getByRole('dialog').waitFor();
};
// Name of the shot: the wallet of the stub, and what to do before the screenshot.
const shots = {
  blocked: ['both', open],
  empty: ['both', settle],
  'paid-back': [
    'both',
    async (page) => {
      await settle(page);
      await page.getByRole('radio', { name: /^I have paid/ }).check();
      await page.getByLabel('Payment reference').fill('re_3Nx9');
      await page.getByLabel('Support ticket').fill('SUP-1042');
      await page.getByRole('checkbox').check();
    },
  ],
  'given-up': [
    'both',
    async (page) => {
      await settle(page);
      await page.getByRole('radio', { name: /gives it up/ }).check();
    },
  ],
  errors: [
    'both',
    async (page) => {
      await settle(page);
      await page.getByRole('radio', { name: /^I have paid/ }).check();
      await send(page);
    },
  ],
  changed: [
    'promo',
    async (page) => {
      await settle(page);
      await page.getByLabel('Support ticket').fill('SUP-1042');
      await send(page);
    },
  ],
  held: ['held', settle],
  'over-cap': ['big', settle],
  waits: [
    'big',
    async (page) => {
      await settle(page);
      await page.getByRole('radio', { name: /^I have paid/ }).check();
      await page.getByLabel('Payment reference').fill('re_3Nx9');
      await page.getByLabel('Support ticket').fill('SUP-1042');
      await page.getByRole('checkbox').check();
      await page.getByRole('button', { name: /^Ask to settle/ }).click();
      await page.getByText('Sent for approval').waitFor();
    },
  ],
  queue: ['both&queue', (page) => page.getByText('SUP-1042').waitFor()],
  'queue-empty': ['none&queue', (page) => page.getByText('No settlements are waiting.').waitFor()],
  approve: ['both&queue', (page) => decide(page, 'Approve…')],
  reject: ['both&queue', (page) => decide(page, 'Reject…')],
};
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 360]) {
    const page = await browser.newPage({ viewport: { width, height: 860 }, colorScheme: scheme });
    for (const [name, [wallet, act]] of Object.entries(shots)) {
      if (process.env.SHOTS && !process.env.SHOTS.split(',').includes(name)) continue;
      await page.goto(`http://localhost:${port}/?wallet=${wallet}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await act(page);
      await page.waitForTimeout(250);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      if (over) console.log(name, width, scheme, 'horizontal overflow');
      await page.screenshot({
        path: join(out, `${name}-${width}-${scheme}.jpg`),
        type: 'jpeg',
        quality: 80,
      });
    }
    await page.close();
  }
}
await browser.close();
server.close();
