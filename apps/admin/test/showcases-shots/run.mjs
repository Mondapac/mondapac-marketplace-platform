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
  if (p.endsWith('/thumb') || p.endsWith('/l256')) {
    // A product photo: a plain drawing in a colour of its own.
    const hue = (Number(/photo-(\d+)/.exec(p)?.[1] ?? 0) * 47) % 360;
    res
      .writeHead(200, { 'content-type': 'image/svg+xml' })
      .end(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="hsl(${hue} 45% 88%)"/><circle cx="20" cy="21" r="11" fill="hsl(${hue} 50% 50%)"/></svg>`,
      );
    return;
  }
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
const only = process.env.SHOTS?.split(',');
const all = [
  ['list', '#list', (p) => p.getByText('Weekend deals').first().waitFor()],
  ['empty', '#empty', (p) => p.getByText('No showcases yet').waitFor()],
  [
    'selected',
    '#list',
    async (p) => {
      await p.getByText('Weekend deals').first().waitFor();
      await p.getByLabel('Select Weekend deals').first().check({ force: true });
      await p.getByLabel('Select Easter treats').first().check({ force: true });
    },
  ],
  [
    'row-menu',
    '#list',
    async (p) => {
      await p.getByText('Weekend deals').first().waitFor();
      await p
        .getByRole('button', { name: /Actions for Winter fruit/ })
        .first()
        .click();
    },
  ],
  ['publish', '#publish', (p) => p.getByText('Fix these before publishing').waitFor()],
  ['create', '#create', (p) => p.getByRole('dialog').waitFor()],
  ['editor', '#editor', (p) => p.getByRole('heading', { name: 'Where and when' }).waitFor()],
  [
    'editor-live',
    '#editor-live',
    (p) => p.getByRole('button', { name: 'Change window' }).waitFor(),
  ],
  ['editor-brand', '#editor-brand', (p) => p.getByText('Al Barakah').waitFor()],
  ['editor-category', '#editor-category', (p) => p.getByText('Dates', { exact: true }).waitFor()],
  [
    'editor-brand-preview',
    '#editor-brand-preview',
    async (p) => {
      await p.getByRole('button', { name: 'Preview' }).click();
      await p.getByText('Golden Harvest').waitFor();
    },
  ],
  [
    'editor-related',
    '#editor-related',
    async (p) => {
      await p.getByRole('switch', { name: /Hide when the product is sold out/ }).waitFor();
      await p.getByRole('switch', { name: /Hide when the product is sold out/ }).click();
    },
  ],
  [
    'editor-related-preview',
    '#editor-related-preview',
    async (p) => {
      await p.getByRole('button', { name: 'Preview' }).click();
      await p.getByText('Choose a product above to see this row.').waitFor();
      const dialog = p.getByRole('dialog');
      await dialog.getByRole('combobox', { name: 'Product open on the page' }).first().click();
      await dialog.getByRole('combobox', { name: 'Search products by name' }).fill('dates');
      await dialog.getByRole('option', { name: /Medjool dates/ }).click();
      await p.getByText('Medjool dates 500 g').first().waitFor();
    },
  ],
  [
    'editor-products',
    '#editor-products',
    (p) => p.getByText('Medjool dates 500 g').first().waitFor(),
  ],
  [
    'editor-one-category',
    '#editor-one-category',
    (p) => p.getByRole('combobox', { name: 'Category', exact: true }).waitFor(),
  ],
  [
    'window-picker-brand',
    '#editor-brand',
    async (p) => {
      await p.getByRole('combobox', { name: 'Add to Chosen brands' }).click();
      await p.getByRole('option', { name: /Noor Foods/ }).click();
    },
  ],
  [
    'window-picker-category',
    '#editor-category',
    async (p) => {
      await p.getByRole('combobox', { name: 'Add to Chosen categories' }).click();
      await p.getByRole('option', { name: /Olive oil/ }).waitFor();
    },
  ],
  // Real drags by the handle: mouse (or touch on a phone), then the keyboard. The shot is taken with
  // a row in the hand.
  [
    'window-drag',
    '#editor-products',
    async (p, phone) => {
      const names = () =>
        p
          .locator('li[data-row]')
          .evaluateAll((rows) => rows.map((row) => row.dataset.row.slice(-2)).join(' '));
      const handle = (name) => p.getByRole('button', { name: new RegExp(`^Drag ${name}`) });
      await handle('Lamb').scrollIntoViewIfNeeded();
      await handle('Medjool').scrollIntoViewIfNeeded();
      const centre = async (one) => {
        const box = await one.boundingBox();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      };
      const [from, to] = [await centre(handle('Medjool')), await centre(handle('Lamb'))];
      const scroll = await p.evaluate(() => globalThis.scrollY);
      if (phone) {
        const cdp = await p.context().newCDPSession(p);
        const touch = (type, y) =>
          cdp.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: type === 'touchEnd' ? [] : [{ x: from.x, y }],
          });
        await touch('touchStart', from.y);
        for (let step = 1; step <= 10; step += 1) {
          await touch('touchMove', from.y + ((to.y - from.y) * step) / 10);
          await p.waitForTimeout(20);
        }
        await touch('touchEnd');
      } else {
        await p.mouse.move(from.x, from.y);
        await p.mouse.down();
        await p.mouse.move(from.x, to.y, { steps: 10 });
        await p.mouse.up();
      }
      await p.waitForTimeout(300);
      console.log(
        'after the drag:',
        await names(),
        'page scrolled by',
        (await p.evaluate(() => globalThis.scrollY)) - scroll,
      );
      await handle('Medjool').focus();
      await p.keyboard.press('Space');
      await p.waitForTimeout(100);
      await p.keyboard.press('ArrowUp');
      await p.waitForTimeout(300);
      await p.keyboard.press('Space');
      await p.waitForTimeout(300);
      console.log('after the keys:', await names());
      console.log('said:', await p.locator('[id^=DndLiveRegion]').first().textContent());
      await handle('Lamb').focus();
      await p.keyboard.press('Space');
      await p.waitForTimeout(100);
      await p.keyboard.press('ArrowDown');
    },
  ],
  // The picker over the page: open, with several ticks. The page behind it must not move.
  [
    'window-picker',
    '#editor-products',
    async (p) => {
      const field = p.getByRole('combobox', { name: 'Add to Chosen products' });
      await field.scrollIntoViewIfNeeded();
      const top = () =>
        p.evaluate(() => [globalThis.scrollY, globalThis.document.body.offsetHeight]);
      const before = await top();
      await field.click();
      await p.getByRole('option', { name: /Red lentils/ }).waitFor();
      console.log('page moved by opening the picker:', String(before) !== String(await top()));
      await p.getByRole('option', { name: /Red lentils/ }).click();
      await p.getByRole('option', { name: /Basmati/ }).click();
    },
  ],
  [
    'window-picker-empty',
    '#editor-products',
    async (p) => {
      await p.getByRole('combobox', { name: 'Add to Chosen products' }).click();
      await p.getByRole('combobox', { name: 'Search products by name' }).fill('zzz');
      await p.getByText('No products found.').waitFor();
    },
  ],
  ['convert-strip', '#convert-strip', (p) => p.getByRole('button', { name: 'Convert' }).waitFor()],
  ['list-failed', '#list-failed', (p) => p.getByText('Not loaded').first().waitFor()],
  [
    'performance-unpublished',
    '#editor',
    async (p) => {
      await p.getByText(/numbers start after it is published/).waitFor();
      await p.getByRole('heading', { name: 'Performance' }).scrollIntoViewIfNeeded();
    },
  ],
  [
    'performance',
    '#editor-live',
    async (p) => {
      await p.getByText('Click rate').waitFor();
      await p.getByRole('heading', { name: 'Performance' }).scrollIntoViewIfNeeded();
    },
  ],
  [
    'editor-conflict',
    '#editor-conflict',
    async (p) => {
      await p.getByLabel(/^Title/u).fill('Weekend deals, edited');
      await p.getByRole('button', { name: 'Save to draft' }).click();
      await p.getByText(/Someone else saved this showcase/u).waitFor();
    },
  ],
  [
    'editor-preview',
    '#editor',
    async (p) => {
      await p.getByRole('button', { name: 'Preview' }).click();
      await p.getByText('Medjool dates 500 g').first().waitFor();
    },
  ],
  ['convert', '#convert', (p) => p.getByRole('button', { name: 'Convert' }).waitFor()],
  [
    'editor-translations',
    '#editor',
    async (p) => {
      await p.getByText(/Persian reviewed/).waitFor();
      await p
        .getByRole('button', { name: /translations/i })
        .first()
        .click();
      await p.getByRole('dialog').waitFor();
    },
  ],
  ['publish-translations', '#publish-tr', (p) => p.getByText(/no reviewed translation/).waitFor()],
  [
    'preview-persian',
    '#editor',
    async (p) => {
      await p.getByText(/Persian reviewed/).waitFor();
      await p.getByRole('button', { name: 'Preview' }).click();
      await p.getByLabel('Title language').first().selectOption('fa');
      await p.getByRole('heading', { name: 'پیشنهادهای آخر هفته' }).first().waitFor();
    },
  ],
  [
    'editor-repeat',
    '#editor',
    async (p) => {
      await p.getByRole('switch', { name: 'Repeat weekly' }).click();
      await p.getByLabel('Kind').selectOption('ramadan');
      await p.getByLabel('Monday').waitFor();
    },
  ],
  [
    'editor-personal',
    '#editor',
    async (p) => {
      await p.getByLabel('Where the products come from').selectOption('for-you');
      await p.getByText(/Each buyer sees their own products/u).waitFor();
    },
  ],
  [
    'editor-live-repeat',
    '#editor-live-repeat',
    (p) => p.getByText('Not showing right now: between its hours').waitFor(),
  ],
  [
    'window-repeat',
    '#editor-live-repeat',
    async (p) => {
      await p.getByRole('button', { name: 'Change window' }).click();
      await p.getByLabel('Saturday').waitFor();
      await p.getByLabel('Saturday').scrollIntoViewIfNeeded();
    },
  ],
  ['convert', '#convert', (p) => p.getByRole('button', { name: 'Convert' }).waitFor()],
  [
    'add-to-page',
    '#add-to-page',
    async (p) => {
      await p.getByLabel('Page', { exact: true }).selectOption({ index: 1 });
      await p.getByLabel('Place on the page').waitFor();
    },
  ],
  [
    'add-to-page-home',
    '#add-to-page-home',
    async (p) => {
      await p.getByLabel('Page', { exact: true }).selectOption({ index: 1 });
      await p.getByLabel('Place on the page').waitFor();
    },
  ],
  // Marketing 4.2: the showcases are in a campaign that sets when they show.
  [
    'campaign-list',
    '?campaign=SCHEDULED#list',
    (p) => p.getByText('Hidden by campaign').first().waitFor({ state: 'attached' }),
  ],
  [
    'campaign-editor',
    '?campaign=ENDED#editor-live',
    (p) => p.getByRole('link', { name: /^Open campaign/u }).waitFor(),
  ],
  [
    'add-to-page-full',
    '#add-to-page-full',
    async (p) => {
      await p.getByLabel('Page', { exact: true }).selectOption({ index: 1 });
      await p.getByText(/is full/u).waitFor();
    },
  ],
];
const shots = only ? all.filter(([name]) => only.includes(name)) : all;
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 375]) {
    for (const [name, hash, ready] of shots) {
      if (process.env.ONLY && !process.env.ONLY.split(',').includes(name)) continue;
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
        hasTouch: width < 640,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/${hash}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await ready(page, width < 640);
      await page.waitForTimeout(250);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      // A dialog is shot as the screen shows it (a full page would show the page behind it).
      await page.screenshot({
        path: join(out, `${name}-${width}-${scheme}.png`),
        fullPage: !name.startsWith('window'),
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
