/* global document, window */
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
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.jpg': 'image/jpeg',
};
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
const LAMB = 'Lamb and beef, ready for the grill';
const editor = (p) => p.getByText('Store: Family Fruit Co').waitFor();
const press = (p, name) => p.getByRole('button', { name, exact: true }).click();
const tab = async (p, name) => {
  await editor(p);
  await p.getByRole('tab', { name }).click();
};
const panel = async (p, name, act = () => {}) => {
  await editor(p);
  await press(p, name);
  await p.getByRole('dialog').waitFor();
  await act(p.getByRole('dialog').first());
};
/** A made-up photo (sky, hill, a sun at the right), picked in the file field `label`. */
async function pickPicture(p, d, label) {
  const data = await p.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 2400;
    canvas.height = 1500;
    const c = canvas.getContext('2d');
    c.fillStyle = '#8ec5e8';
    c.fillRect(0, 0, 2400, 1500);
    c.fillStyle = '#6a9a4a';
    c.beginPath();
    c.ellipse(900, 1500, 1500, 600, 0, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#f2c14e';
    c.beginPath();
    c.arc(1900, 420, 180, 0, Math.PI * 2);
    c.fill();
    return canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
  });
  await d.getByLabel(label).setInputFiles({
    name: 'hill.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(data, 'base64'),
  });
  await p.getByText(/The picture will be|This part is/).waitFor();
}
const preview = async (p, size) => {
  await editor(p);
  await press(p, 'Preview slider');
  await p.getByRole('dialog', { name: 'Preview of Home top' }).waitFor();
  if (size !== undefined) await press(p, size);
};
const shots = [
  ['list', '#list', (p) => p.getByText('Summer campaign').first().waitFor()],
  ['schedule', '#schedule', (p) => p.getByText('Summer campaign').first().waitFor()],
  [
    'panel-weekly',
    '#editor',
    (p) =>
      panel(p, LAMB, async (d) => {
        await d.getByRole('radio', { name: 'Every week' }).click();
        await d.getByRole('radio', { name: 'Phones' }).click();
        await d.getByText('Show on').first().scrollIntoViewIfNeeded();
      }),
  ],
  ['list-empty', '#list-empty', (p) => p.getByText('No sliders yet').waitFor()],
  [
    'new',
    '#list',
    async (p) => {
      await press(p, 'Create slider');
      await p.getByRole('radio', { name: 'A copy of another slider' }).click();
    },
  ],
  [
    'new-file',
    '#list',
    async (p) => {
      await press(p, 'Create slider');
      await p.getByRole('radio', { name: 'From a slider file' }).click();
    },
  ],
  [
    'to-market',
    '#list',
    async (p) => {
      await p.getByRole('button', { name: 'Actions for Home top' }).click();
      await p.getByRole('menuitem', { name: 'Copy to another Market…' }).click();
      await p.getByRole('dialog').waitFor();
    },
  ],
  ['editor-warnings', '#warnings', editor],
  ['editor', '#editor', editor],
  [
    'performance',
    '#editor',
    async (p) => {
      await tab(p, 'Performance');
      await p.getByText('71,204').waitFor();
    },
  ],
  ['preview', '#editor', (p) => preview(p)],
  ['preview-phone', '#editor', (p) => preview(p, 'Phone')],
  [
    'preview-from-panel',
    '#editor',
    (p) =>
      panel(p, 'Edit Boxing Day fruit boxes', (d) =>
        d.getByRole('button', { name: 'Preview slider' }).click(),
      ),
  ],
  ['preview-plain', '#plain', (p) => preview(p)],
  ['editor-missing', '#missing', editor],
  ['editor-empty', '#empty', (p) => p.getByText('No slides yet').waitFor()],
  ['editor-paused', '#paused', editor],
  ['editor-readonly', '#readonly', editor],
  ['editor-approval', '#editor-only', editor],
  ['display', '#editor', (p) => tab(p, 'Display')],
  [
    'display-peek',
    '#editor',
    async (p) => {
      await tab(p, 'Display');
      await p.getByRole('radio', { name: /^Peek/ }).click();
      await p.getByLabel('Title above the row').fill('Eid gifts from local stores');
    },
  ],
  [
    'display-cards',
    '#editor',
    async (p) => {
      await tab(p, 'Display');
      await p.getByRole('radio', { name: /^Cards/ }).click();
      await p.getByLabel('Title above the row').fill('Shop by occasion');
    },
  ],
  ['history', '#editor', (p) => tab(p, 'History')],
  // Marketing 4.2: the slides are in a campaign that sets when they show.
  [
    'campaign-editor',
    '?campaign=SCHEDULED#editor',
    (p) => p.getByText('Hidden by campaign').first().waitFor(),
  ],
  [
    'panel-campaign',
    '?campaign=RUNNING#editor',
    (p) =>
      panel(p, LAMB, (d) =>
        d.getByText('A campaign sets when this slide shows').scrollIntoViewIfNeeded(),
      ),
  ],
  ['panel', '#editor', (p) => panel(p, LAMB)],
  ['panel-link', '#editor', (p) => panel(p, 'Fix the link of Fresh from the dairy')],
  [
    'panel-store',
    '#editor',
    (p) =>
      panel(p, 'Edit Boxing Day fruit boxes', (d) =>
        d.getByRole('combobox', { name: 'Store' }).click(),
      ),
  ],
  [
    'panel-when',
    '#editor',
    (p) =>
      panel(p, 'Edit Boxing Day fruit boxes', (d) =>
        d.getByText('Paid placement').scrollIntoViewIfNeeded(),
      ),
  ],
  ['offer-rows', '#offer', editor],
  [
    'panel-offer-held',
    '#offer',
    (p) =>
      panel(p, LAMB, (d) =>
        d.getByText('Show the offer line on the slide').scrollIntoViewIfNeeded(),
      ),
  ],
  [
    'panel-offer-platform',
    '#offer',
    (p) =>
      panel(p, LAMB, async (d) => {
        await d.getByRole('radio', { name: 'Platform offer' }).click();
        await d.getByText('Show the offer line on the slide').scrollIntoViewIfNeeded();
      }),
  ],
  [
    'panel-offer-product',
    '#editor',
    (p) =>
      panel(p, LAMB, async (d) => {
        await d.getByRole('radio', { name: 'With an offer' }).click();
        await d.getByRole('radio', { name: 'Product on special' }).click();
        await d.getByText('Show the offer line on the slide').scrollIntoViewIfNeeded();
      }),
  ],
  [
    'panel-ready-picture',
    '#editor',
    (p) =>
      panel(p, LAMB, async (d) => {
        await d.getByRole('button', { name: 'Ready-made pictures' }).click();
        await p.getByText('Meat', { exact: true }).click();
        await p.getByRole('button', { name: 'Use this picture' }).click();
        await d.getByText('Phone picture').first().scrollIntoViewIfNeeded();
      }),
  ],
  ['panel-picture-only', '#editor', (p) => panel(p, 'Date Fest: date boxes from $12')],
  // Slider PR 2.2: the point that stays in view, the phone picture and the crop dialog.
  [
    'panel-focus',
    '#phone',
    (p) => panel(p, LAMB, (d) => d.getByText('Phone picture').first().scrollIntoViewIfNeeded()),
  ],
  ['preview-phone-picture', '#phone', (p) => preview(p, 'Phone')],
  ['crop', '#editor', (p) => panel(p, LAMB, (d) => pickPicture(p, d, 'Replace picture'))],
  ['crop-phone', '#editor', (p) => panel(p, LAMB, (d) => pickPicture(p, d, 'Add phone picture'))],
  [
    'crop-small',
    '#editor',
    (p) =>
      panel(p, LAMB, async (d) => {
        await pickPicture(p, d, 'Replace picture');
        await p.getByLabel('Frame size').fill('35');
      }),
  ],
  [
    'ready-pictures',
    '#editor',
    (p) => panel(p, LAMB, (d) => d.getByRole('button', { name: 'Ready-made pictures' }).click()),
  ],
  [
    'add-from',
    '#editor',
    async (p) => {
      await editor(p);
      await press(p, 'Add from another slider');
      await p.getByRole('checkbox', { name: LAMB }).check();
    },
  ],
];
const dialogs = /^(new|preview|panel|ready|add-from|crop|to-market)/;
const only = process.argv[3]?.split(',');
const jobs = ['light', 'dark'].flatMap((scheme) =>
  [1280, 375].flatMap((width) =>
    shots
      .filter(([name]) => only === undefined || only.includes(name))
      .map((shot) => ({ scheme, width, shot })),
  ),
);
async function take({ scheme, width, shot: [name, hash, ready] }) {
  const ctx = await browser.newContext({
    viewport: { width, height: 900 },
    colorScheme: scheme,
    deviceScaleFactor: 1,
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  // A picture of the library, as the relay would answer it.
  // The tall size (a phone picture) is a tall drawing.
  await page.route('**/api/storefront/slide-images/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: route.request().url().endsWith('/mobile-small')
        ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 10"><rect width="8" height="10" fill="#5a7"/><circle cx="4" cy="3" r="2" fill="#eb7"/></svg>'
        : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#a65"/><circle cx="11.5" cy="3.6" r="2" fill="#eb7"/></svg>',
    }),
  );
  await page.goto(`http://localhost:${port}/${hash}`);
  await page.evaluate((s) => document.documentElement.setAttribute('data-theme', s), scheme);
  try {
    await ready(page);
  } catch (error) {
    console.log(name, width, scheme, 'FAILED', String(error).split('\n')[0]);
  }
  await page.waitForTimeout(250);
  const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  if (over) console.log(name, width, scheme, 'overflows sideways');
  await page.screenshot({
    path: join(out, `${name}-${width}-${scheme}.jpg`),
    type: 'jpeg',
    quality: 72,
    fullPage: !dialogs.test(name),
  });
  await ctx.close();
}
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let job = jobs.shift(); job !== undefined; job = jobs.shift()) await take(job);
  }),
);
await browser.close();
server.close();
