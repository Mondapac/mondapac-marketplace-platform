import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.argv[2] ?? join(here, 'out');
// Only the shots whose name starts with this (all without it).
const only = process.argv[3] ?? '';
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
// The Preview window's frame: SITE_DIST is a built page of the buyer site; without it, a blank page.
const siteDist = process.env.SITE_DIST;
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/popup-preview' && siteDist === undefined) {
    res.writeHead(200, { 'content-type': 'text/html' }).end('<p>Buyer site</p>');
    return;
  }
  // A picture of the slide library: a plain drawing, its colour from the id; a poster for a popup.
  if (p.startsWith('/api/storefront/slide-images/')) {
    const size = p.split('/').at(-1);
    if (size.startsWith('popup') || size.startsWith('mobile')) {
      const [w, h] = size.startsWith('popup') ? [1200, 900] : [800, 1000];
      res
        .writeHead(200, { 'content-type': 'image/svg+xml' })
        .end(
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="sans-serif" font-weight="700" text-anchor="middle" fill="#fff"><rect width="${w}" height="${h}" fill="#0b5f57"/><circle cx="${w / 2}" cy="${h * 0.28}" r="110" fill="#f2b632"/><circle cx="${w / 2 + 45}" cy="${h * 0.28 - 25}" r="95" fill="#0b5f57"/><text x="${w / 2}" y="${h * 0.62}" font-size="110">Eid Mubarak</text><text x="${w / 2}" y="${h * 0.75}" font-size="52">Fresh lamb, dates and sweets</text></svg>`,
        );
      return;
    }
    const hue = (parseInt(p.split('/').at(-2).slice(-2), 16) * 47) % 360;
    res
      .writeHead(200, { 'content-type': 'image/svg+xml' })
      .end(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 360" width="960" height="360"><rect width="960" height="360" fill="hsl(${hue} 45% 70%)"/><circle cx="480" cy="190" r="120" fill="hsl(${hue} 50% 45%)"/><rect y="290" width="960" height="70" fill="hsl(${hue} 35% 35%)"/></svg>`,
      );
    return;
  }
  const site = siteDist !== undefined && (p === '/popup-preview' || !existsSync(join(dist, p)));
  const f = join(site ? siteDist : dist, p === '/' || !extname(p) ? 'index.html' : p);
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
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const turnOff = async (page) => {
  await page.getByRole('switch').first().click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('dialog').waitFor();
};
const openPreview = async (page, size) => {
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  await page.locator('iframe').waitFor();
  await page.getByText('Loading the preview').waitFor({ state: 'detached' });
  if (size !== undefined) await page.getByRole('button', { name: size, exact: true }).click();
  await page.waitForTimeout(800);
};
/** A new popup past its start window, from the Category sale template. */
const startNew = async (page) => {
  await page.getByRole('radio', { name: 'Category sale' }).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('textbox').first().waitFor();
};
/** Leaves only one card of the editor in sight, so the shot is of that card. */
const toCard = async (page, name) => {
  const card = page.getByRole('region', { name, exact: true });
  await card.waitFor();
  await card.evaluate((node) => {
    const hide = (each) => (each.style.display = 'none');
    [...node.parentElement.children].filter((each) => each !== node).forEach(hide);
  });
};
const orderCard = async (page, press) => {
  await page.getByText(/nothing to order|Moving changes only/u).waitFor();
  if (press !== undefined) await page.getByRole('button', { name: press }).click({ force: true });
  await toCard(page, 'Order');
};
const shots = [
  ['list', '#list', (p) => p.getByText('Eid specials').first().waitFor()],
  [
    'list-calendar',
    '#list',
    async (p) => {
      await p.getByRole('radio', { name: 'Calendar' }).click();
      await p.getByText('is ordered before').filter({ visible: true }).first().waitFor();
    },
  ],
  ['list-off', '#list-off', (p) => p.getByText('Eid specials').first().waitFor()],
  // Marketing 4.2: the popups are in a campaign that sets when they show.
  [
    'campaign-list',
    '?campaign=SCHEDULED#list',
    (p) => p.getByText('Hidden by campaign').first().waitFor({ state: 'attached' }),
  ],
  ...['SCHEDULED', 'RUNNING', 'ENDED'].map((state) => [
    `campaign-editor-${state.toLowerCase()}`,
    `?campaign=${state}#performance`,
    (p) => p.getByRole('link', { name: /^Open campaign/u }).waitFor(),
  ]),
  ...['RUNNING', 'ENDED'].map((state) => [
    `campaign-two-${state.toLowerCase()}`,
    `?campaign=${state}&two#performance`,
    (p) => p.getByText('Dates and dried fruit').waitFor(),
  ]),
  [
    'campaign-failed',
    '?campaign=FAILED#performance',
    (p) => p.getByText('could not check if a campaign').waitFor(),
  ],
  ['settings', '#settings', (p) => p.getByRole('switch').first().waitFor()],
  ['settings-turn-off', '#settings', (p) => turnOff(p)],
  ['start', '#new', (p) => p.getByRole('dialog').waitFor()],
  ['editor-new', '#new', startNew],
  [
    'editor-errors',
    '#new',
    async (p) => {
      await startNew(p);
      await p.getByRole('button', { name: 'Save to draft' }).click();
      await p.getByText('Some fields need attention').waitFor();
    },
  ],
  [
    'editor-unsaved',
    '#draft',
    async (p) => {
      await p.getByLabel('Headline', { exact: true }).fill('Eid specials for the family');
      await p.getByRole('radio', { name: 'Custom' }).check();
      await p.getByRole('button', { name: /^Where/u }).click();
    },
  ],
  [
    'editor-unsaved-top',
    '#draft',
    async (p) => {
      await p.getByLabel('Headline', { exact: true }).fill('Eid specials for the family');
      await p.getByText('Save your changes to the draft first.').waitFor();
    },
  ],
  ['editor-top-bar', '#top-bar', (p) => p.getByRole('radio', { name: 'Start' }).waitFor()],
  ['picture-fields', '#pictures', (p) => p.getByRole('group', { name: /^Phone/u }).waitFor()],
  ['design-fields', '#design', (p) => p.getByRole('group', { name: /^Designed/u }).waitFor()],
  [
    'design-errors',
    '#new',
    async (p) => {
      await p.getByRole('radio', { name: 'Picture only' }).check();
      await p.getByRole('button', { name: 'Continue' }).click();
      await p.getByRole('button', { name: 'Save to draft' }).click();
      await p.getByText('Some fields need attention').waitFor();
    },
  ],
  [
    'design-library-open',
    '#design',
    async (p) => {
      await p.getByRole('button', { name: 'Choose a designed picture' }).click();
      await p.getByRole('button', { name: 'Show more' }).waitFor();
    },
  ],
  [
    'design-review',
    '#design-review',
    async (p) => {
      await p.getByRole('dialog').waitFor();
      await p.waitForLoadState('networkidle');
    },
  ],
  [
    'picture-library-open',
    '#pictures',
    async (p) => {
      await p.getByRole('button', { name: 'Choose a picture' }).click();
      await p.getByRole('button', { name: 'Show more' }).waitFor();
    },
  ],
  [
    'picture-ready-only-open',
    '#pictures-ready-only',
    (p) => p.getByRole('button', { name: 'Choose a picture' }).click(),
  ],
  ['where-picked', '#where', (p) => p.getByText(/^Shows on the home page, Meat/u).waitFor()],
  [
    'where-list-open',
    '#where',
    async (p) => {
      await p.getByRole('combobox', { name: 'Add to Categories' }).click();
      await p.getByRole('option', { name: /Bakery/u }).waitFor();
    },
  ],
  [
    'where-unserved',
    '#unserved',
    (p) =>
      p
        .getByRole('button', { name: /^Remove/u })
        .first()
        .waitFor(),
  ],
  ['editor-draft', '#draft', (p) => p.getByRole('textbox').first().waitFor()],
  ['editor-blocked', '#blocked', (p) => p.getByText('A word that is not allowed').waitFor()],
  ['editor-pending', '#pending', (p) => p.getByRole('textbox').first().waitFor()],
  ['editor-performance', '#performance', (p) => p.getByText('On phones').waitFor()],
  ['offer-first-order', '#offer-first-order', (p) => p.getByText('Written from').waitFor()],
  [
    'offer-list',
    '#offer-list',
    async (p) => {
      await p.getByRole('combobox', { name: 'Platform offer' }).click();
      await p.getByRole('option', { name: /Ramadan boxes/u }).waitFor();
    },
  ],
  ['offer-special', '#offer-special', (p) => p.getByText('Written from').waitFor()],
  ['offer-missing', '#offer-missing', (p) => p.getByText('The attached offer').waitFor()],
  ['offer-failed', '#offer-failed', (p) => p.getByText('could not be loaded').waitFor()],
  ['offer-off', '#offer-off', (p) => p.getByText('Promotions are off').waitFor()],
  ['offer-approve', '#offer-approve', (p) => p.getByRole('dialog').waitFor()],
  ['order-list', '#order', (p) => orderCard(p, 'Move down')],
  ['order-top', '#order-top', (p) => orderCard(p, 'Move up')],
  ['order-alone', '#order-alone', (p) => orderCard(p)],
  [
    'timing-offer-end',
    '#offer-platform',
    async (p) => {
      await p.getByRole('switch', { name: 'End with the offer' }).click();
      await toCard(p, 'When & how often');
    },
  ],
  ['timing-offer-off', '#offer-first-order', (p) => toCard(p, 'When & how often')],
  ['offer-extended', '#extended', (p) => p.getByText('The offer was extended').waitFor()],
  ['editor-review', '#review', (p) => p.getByRole('dialog').waitFor()],
  ['review-first', '#pending', (p) => p.getByRole('button', { name: 'Review…' }).click()],
  ['review-own', '#own', (p) => p.getByRole('dialog').waitFor()],
  [
    'versions-menu',
    '#versions',
    async (p) => {
      await p.getByRole('button', { name: 'Actions for v2' }).click();
      await p.getByRole('menuitem', { name: 'Restore' }).waitFor();
    },
  ],
  [
    'versions-restore',
    '#versions',
    async (p) => {
      await p.getByRole('button', { name: 'Actions for v2' }).click();
      await p.getByRole('menuitem', { name: 'Restore' }).click();
      await p.getByRole('dialog').waitFor();
    },
  ],
  [
    'duplicate',
    '#versions',
    async (p) => {
      await p.getByRole('button', { name: 'More actions' }).click();
      await p.getByRole('menuitem', { name: 'Duplicate' }).click();
      await p.getByRole('dialog').waitFor();
    },
  ],
  ['translation-warning', '#translated', (p) => p.getByText('Not fully translated').waitFor()],
  [
    'translation-open',
    '#translated',
    async (p) => {
      await p.getByText('Arabic missing').waitFor();
      await p.getByRole('button', { name: 'Translations' }).click();
      await p.getByRole('dialog').waitFor();
    },
  ],
  [
    'translation-preview',
    '#translated',
    async (p) => {
      await openPreview(p);
      await p.getByLabel('Language').selectOption('fa');
      await p.getByText('Loading the preview').waitFor({ state: 'detached' });
      await p.waitForTimeout(800);
    },
  ],
  ['editor-preview', '#draft', (p) => openPreview(p)],
  ['sign-up-start', '#new', (p) => p.getByRole('radio', { name: 'Guest sign-up' }).check()],
  ['sign-up-editor', '#sign-up', (p) => p.getByLabel('Opens from page number').waitFor()],
  [
    'sign-up-errors',
    '#sign-up',
    async (p) => {
      await p.getByLabel('Benefit 1').fill('Save 20% on your first order');
      await p.getByLabel('Comparison group').fill('80');
      await p.getByLabel('Opens from page number').fill('1');
      await p.getByRole('switch', { name: 'No end date' }).click();
      await p.getByRole('button', { name: 'Save to draft' }).click();
      await p.getByText('Some fields need attention').waitFor();
    },
  ],
  [
    'sign-up-art-fields',
    '#sign-up-art',
    (p) => p.getByText('Pictures in other languages').waitFor(),
  ],
  [
    'sign-up-art-errors',
    '#sign-up',
    async (p) => {
      await p.getByRole('radio', { name: 'Designed picture' }).check();
      await p.getByText('What to tell the designer').click();
      await p.getByRole('button', { name: 'Add language' }).click();
      await p.getByRole('button', { name: 'Save to draft' }).click();
      await p.getByText('Some fields need attention').waitFor();
    },
  ],
  // The languages, and the end of the window with the ticks it asks for.
  ...[
    ['', (p) => p.getByRole('heading', { name: 'Persian' })],
    ['-plain', (p) => p.getByText('Tick both boxes')],
  ].map(([kind, target]) => [
    `sign-up-art${kind}-review`,
    `#sign-up-art${kind}-review`,
    async (p) => {
      await p.getByRole('dialog').waitFor();
      await p.waitForLoadState('networkidle');
      if (kind !== '') await p.getByRole('button', { name: 'Approve', exact: true }).click();
      await target(p).evaluate((node) => node.scrollIntoView({ block: 'center' }));
    },
  ]),
  [
    'sign-up-offer-live',
    '#sign-up-offer-live',
    (p) => p.getByText('was changed after this form was saved, so').waitFor(),
  ],
  [
    'sign-up-promotions-off',
    '#sign-up-promotions-off',
    (p) => p.getByText('so no discount can be linked').waitFor(),
  ],
  [
    'sign-up-offer-review',
    '#sign-up-offer-review',
    async (p) => {
      await p.getByRole('dialog').waitFor();
      await p.getByText('exactly this one').evaluate((node) => node.scrollIntoView());
    },
  ],
  ['sign-up-review', '#sign-up-review', (p) => p.getByRole('dialog').waitFor()],
  ['editor-preview-phone', '#draft', (p) => openPreview(p, 'Phone')],
];
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 375]) {
    for (const [name, hash, ready] of shots.filter(([each]) => each.startsWith(only))) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 1,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/${hash}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await ready(page);
      await page.waitForTimeout(250);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `${name}-${width}-${scheme}.png`),
        fullPage:
          !/preview|start|unsaved|review|versions|duplicate|approve|open|^order|extended|warning/u.test(
            name,
          ),
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
