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
const limits = async (page) => {
  await page.getByRole('button', { name: 'Change Tax invoice limits' }).click();
  await page.getByLabel('Tax invoice needed from (AUD)').fill('100');
};
const check = async (page) => {
  await limits(page);
  await page.getByLabel('Start day').fill('2027-02-01');
  await page.getByRole('button', { name: 'Check change' }).click();
  await page.getByText('What changes').waitFor();
};
const choice = async (page) => {
  await page.getByRole('button', { name: 'Change GST when Mondapac pays a discount' }).click();
  await page.getByRole('radio', { name: /after Mondapac/ }).check();
  await page.getByLabel('Start day').fill('2027-02-01');
};
const terms = async (page) => {
  await page.getByRole('button', { name: 'Change Sellers accept new Seller terms' }).click();
  await page.getByRole('radio', { name: /then stop their sales/ }).check();
};
const buyerTerms = async (page) => {
  await page.getByRole('button', { name: 'Change Tell buyers about new Terms of use' }).click();
  await page.getByRole('radio', { name: /Send an email/ }).check();
};
const gate = async (page) => {
  await page.getByRole('button', { name: 'Change Sellers closed for buying over GST' }).click();
  await page.getByRole('radio', { name: "Buyers can't buy" }).check();
  await page.getByRole('radio', { name: 'Stop buying after the date' }).check();
  await page.getByLabel('Start day').fill('2027-02-01');
};
const menu = (item) => async (page) => {
  await page
    .getByRole('button', { name: /^Actions for/ })
    .first()
    .click();
  await page.getByRole('menuitem', { name: item }).click();
};
/** Each picture: its name, the case of main.tsx and what is opened first. */
const shots = [
  ['open', 'open'],
  ['new', 'new'],
  ['zz', 'zz'],
  ['read', 'read'],
  ['broken', 'broken'],
  ['change', 'new', limits],
  [
    'errors',
    'new',
    async (page) => {
      await page.getByRole('button', { name: 'Change Tax invoice limits' }).click();
      await page.getByRole('button', { name: 'Check change' }).click();
      await page.getByLabel('Tax invoice needed from (AUD)').fill('x');
    },
  ],
  [
    'messages',
    'new',
    async (page) => {
      await page.getByRole('button', { name: 'Change Marketing messages to buyers' }).click();
      await page.getByRole('button', { name: 'Check change' }).click();
      await page.getByLabel('Quiet hours end').fill('20:00');
    },
  ],
  ['check', 'new', check],
  ['early', 'early', check],
  ['choice', 'new', choice],
  ['terms', 'new', terms],
  ['buyer-terms', 'new', buyerTerms],
  [
    'choice-check',
    'new',
    async (page) => {
      await choice(page);
      await page.getByRole('button', { name: 'Check change' }).click();
      await page.getByText('What changes').waitFor();
    },
  ],
  ['gate', 'new', gate],
  [
    'gate-check',
    'new',
    async (page) => {
      await gate(page);
      await page.getByRole('button', { name: 'Check change' }).click();
      await page.getByText(/couldn't buy from/).waitFor();
    },
  ],
  [
    'commission',
    'new',
    async (page) => {
      await page.getByRole('button', { name: 'Change GST on commission' }).click();
    },
  ],
  [
    'conflict',
    'new',
    async (page) => {
      await check(page);
      await page.getByLabel(/^Reason/).fill('The law changed on 1 July.');
      await page.getByRole('button', { name: 'Schedule' }).click();
      await page.getByRole('button', { name: 'Show it as it is now' }).waitFor();
    },
  ],
  ['view', 'open', menu('View')],
  ['cancel', 'open', menu(/^Cancel change/)],
  [
    'deletes',
    'deletes',
    async (page) => {
      await page.getByRole('button', { name: 'Change How long browsing history is kept' }).click();
      await page.getByLabel('Keep for signed-in buyers (months)').fill('6');
      await page.getByLabel('Start day').fill('2027-02-01');
      await page.getByRole('button', { name: 'Check change' }).click();
      await page.getByText('What changes').waitFor();
    },
  ],
  ['hold', 'new', (page) => page.getByRole('switch', { name: 'Sign-in records' }).click()],
  ['second', 'second'],
  [
    'approve',
    'second',
    async (page) => {
      await page.getByRole('button', { name: /^Approve: / }).click();
      await page.getByText('What changes').waitFor();
    },
  ],
  ['hold-end', 'open', (page) => page.getByRole('switch', { name: 'Sign-in records' }).click()],
];
const wanted = process.argv[3]?.split(',');
for (const [name, variant, act] of shots) {
  if (wanted && !wanted.includes(name)) continue;
  for (const [width, scheme] of [
    [1280, 'light'],
    [375, 'light'],
    [768, 'light'],
    [1280, 'dark'],
  ]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 800 },
      colorScheme: scheme,
      reducedMotion: 'reduce',
    });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?v=${variant}`);
    await page.evaluate(
      (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
      scheme,
    );
    await page.getByRole('heading', { name: 'Rules', level: 1 }).waitFor();
    await act?.(page);
    await page.waitForTimeout(150);
    const over = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
    );
    if (over) console.log('overflow:', name, width);
    await page.screenshot({
      path: join(out, `${name}-${width}-${scheme}.jpg`),
      type: 'jpeg',
      quality: 80,
      fullPage: act === undefined,
    });
    await ctx.close();
  }
}
await browser.close();
server.close();
