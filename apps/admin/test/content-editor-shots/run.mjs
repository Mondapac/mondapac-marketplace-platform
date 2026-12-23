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
const navShots = [
  ['nav', '#nav', (p) => p.getByRole('region', { name: 'Left menu' }).waitFor()],
  [
    'nav-empty',
    '#nav-empty',
    (p) => p.getByText(/Buyers will see the live category tree/).waitFor(),
  ],
  [
    'nav-readonly',
    '#nav-readonly',
    (p) => p.getByText(/view the navigation but not change/).waitFor(),
  ],
  [
    'nav-errors',
    '#nav-errors',
    async (p) => {
      await p.getByLabel('Label').first().fill('Changed');
      await p.getByRole('button', { name: 'Save to draft' }).click();
      await p.getByText('Check the marked fields and try again.').waitFor();
    },
  ],
  [
    'nav-dirty-approver',
    '#nav-approve',
    async (p) => {
      await p.getByLabel('Label').first().fill('Changed');
      await p.getByText('Save the draft first.').waitFor();
    },
  ],
  [
    'nav-approve-dialog',
    '#nav-approve',
    async (p) => {
      await p.getByRole('button', { name: 'Approve', exact: true }).click();
      await p.getByRole('heading', { name: 'Approve this navigation?' }).waitFor();
    },
  ],
  [
    'nav-changed',
    '#nav-changed',
    async (p) => {
      await p.getByRole('button', { name: 'Approve', exact: true }).first().click();
      await p.getByRole('button', { name: 'Approve', exact: true }).last().click();
      await p.getByText(/draft changed after you opened/).waitFor();
    },
  ],
  [
    'nav-restore',
    '#nav',
    async (p) => {
      await p.getByRole('button', { name: 'Restore version 1' }).click();
      await p.getByRole('heading', { name: 'Restore version 1?' }).waitFor();
    },
  ],
];
const openPicker = async (p) => {
  await p.getByRole('region', { name: 'Main' }).getByRole('button', { name: 'Add module' }).click();
  await p.getByRole('menuitem', { name: 'Showcase' }).click();
  await p.getByRole('heading', { name: 'Add module to Main' }).waitFor();
};
const scShots = [
  ['sc-rows', '#sc-rows', (p) => p.getByText('Not shown: too few products').waitFor()],
  [
    'sc-add-menu',
    '#sc-one',
    async (p) => {
      await p
        .getByRole('region', { name: 'Main' })
        .getByRole('button', { name: 'Add module' })
        .click();
      await p.getByRole('menuitem', { name: 'Showcase' }).waitFor();
    },
  ],
  [
    'sc-picker',
    '#sc-one',
    async (p) => {
      await openPicker(p);
      await p.getByText('Weekend deals · Live · Deal band').waitFor();
      await p.getByLabel(/Weekend deals/).check({ force: true });
    },
  ],
  [
    'sc-picker-nomatch',
    '#sc-one',
    async (p) => {
      await openPicker(p);
      await p.getByLabel('Search showcases').fill('zzz');
      await p.getByText('No showcase has that name.').waitFor();
    },
  ],
  [
    'sc-picker-full',
    '#sc-full',
    async (p) => {
      await openPicker(p);
      await p
        .getByText(/already holds 8 showcases/)
        .first()
        .waitFor();
    },
  ],
  [
    'sc-picker-add-error',
    '#sc-add-error',
    async (p) => {
      await openPicker(p);
      await p.getByLabel(/Weekend deals/).check({ force: true });
      await p.getByRole('button', { name: 'Add showcase' }).click();
      await p.getByText(/That place is full/).waitFor();
    },
  ],
  [
    'sc-picker-load-failed',
    '#sc-load-failed',
    async (p) => {
      await openPicker(p);
      await p.getByText(/could not be read/).waitFor();
    },
  ],
  [
    'sc-picker-empty',
    '#sc-empty',
    async (p) => {
      await openPicker(p);
      await p.getByText(/no showcases yet/).waitFor();
    },
  ],
  [
    'sc-new',
    '#sc-one',
    async (p) => {
      await openPicker(p);
      await p.getByRole('button', { name: 'New showcase' }).click();
      await p.getByRole('button', { name: 'Create and open' }).click();
      await p.getByText('Enter a name.').waitFor();
    },
  ],
  [
    'sc-new-error',
    '#sc-new-error',
    async (p) => {
      await openPicker(p);
      await p.getByRole('button', { name: 'New showcase' }).click();
      await p.getByLabel(/^Name/).fill('Spring picks');
      await p.getByRole('button', { name: 'Create and open' }).click();
      await p.getByText(/could not be made/).waitFor();
    },
  ],
];
const contentShots = [
  ['content', '#content', (p) => p.getByRole('heading', { name: 'Hero' }).waitFor()],
  ['content-system', '#content-system', (p) => p.getByText(/Filled by the app/).waitFor()],
  [
    'content-readonly',
    '#content-readonly',
    (p) => p.getByText(/view this page but not change/).waitFor(),
  ],
  [
    'content-edit-banner',
    '#content',
    async (p) => {
      await p.getByRole('button', { name: /^Edit/ }).first().click();
      await p.getByRole('heading', { name: 'Edit Banner' }).waitFor();
    },
  ],
  [
    'content-edit-errors',
    '#edit-errors',
    async (p) => {
      await p.getByRole('button', { name: /^Edit/ }).first().click();
      await p.getByLabel(/^Title/).fill('');
      await p.getByRole('button', { name: 'Save to draft' }).click();
      await p.getByText('Check the marked fields and try again.').waitFor();
    },
  ],
  [
    'content-edit-text',
    '#content',
    async (p) => {
      await p.getByRole('button', { name: /^Edit/ }).nth(4).click();
      await p.getByRole('heading', { name: 'Edit Text' }).waitFor();
    },
  ],
  [
    'content-add-menu',
    '#content',
    async (p) => {
      await p.getByRole('button', { name: 'Add module' }).nth(2).click();
      await p.getByRole('menuitem', { name: 'Image and text' }).waitFor();
    },
  ],
  [
    'content-add-shelf',
    '#content',
    async (p) => {
      await p.getByRole('button', { name: 'Add module' }).nth(2).click();
      await p.getByRole('menuitem', { name: 'Product shelf' }).click();
      await p.getByRole('heading', { name: 'Add Product shelf' }).waitFor();
    },
  ],
  [
    'content-remove',
    '#content',
    async (p) => {
      await p.getByRole('button', { name: 'More actions for Product shelf' }).first().click();
      await p.getByRole('menuitem', { name: 'Remove' }).click();
      await p.getByRole('heading', { name: 'Remove Product shelf?' }).waitFor();
    },
  ],
  [
    'content-stale',
    '#content-stale',
    async (p) => {
      await p.getByRole('switch', { name: 'Show Banner to buyers' }).click();
      await p.getByText(/changed since you opened it/).waitFor();
    },
  ],
  [
    'versions',
    '#versions',
    (p) => p.getByRole('list', { name: 'Versions of this page' }).waitFor(),
  ],
  ['versions-empty', '#versions-empty', (p) => p.getByText('No version was saved yet.').waitFor()],
  [
    'versions-readonly',
    '#versions-readonly',
    (p) => p.getByText(/view this page but not change/).waitFor(),
  ],
  [
    'versions-open',
    '#versions',
    async (p) => {
      await p.getByRole('button', { name: /Version 2 · Spring sale/ }).click();
      await p.getByText('Section “Picks” added').waitFor();
    },
  ],
  [
    'versions-changes',
    '#versions',
    async (p) => {
      await p.getByRole('radio', { name: 'Changes' }).click();
      await p.getByRole('table', { name: /Changes in every version/ }).waitFor();
    },
  ],
  [
    'versions-preview',
    '#versions',
    async (p) => {
      await p.getByRole('button', { name: /Version 2 · Spring sale/ }).click();
      await p.getByRole('button', { name: 'Preview version 2' }).click();
      await p.getByRole('dialog').waitFor();
      await p.getByText('Version 2 as it was saved').waitFor();
    },
  ],
  [
    'versions-restore',
    '#versions',
    async (p) => {
      await p.getByRole('button', { name: /Version 2 · Spring sale/ }).click();
      await p.getByRole('button', { name: 'Restore version 2 to draft…' }).click();
      await p.getByRole('heading', { name: 'Restore version 2?' }).waitFor();
      await p.getByRole('radio', { name: /Content, layout and page settings/ }).check();
    },
  ],
  [
    'versions-name',
    '#versions',
    async (p) => {
      await p.getByRole('button', { name: /Version 2 · Spring sale/ }).click();
      await p.getByRole('button', { name: 'Rename…' }).click();
      await p.getByRole('heading', { name: 'Name version 2' }).waitFor();
    },
  ],
  [
    'versions-discard',
    '#versions',
    async (p) => {
      await p.getByRole('button', { name: 'Discard draft' }).click();
      await p.getByRole('heading', { name: 'Discard the draft?' }).waitFor();
    },
  ],
  [
    'versions-gone',
    '#versions-gone',
    async (p) => {
      await p.getByRole('button', { name: /Version 1/ }).click();
      await p.getByRole('button', { name: 'Restore version 1 to draft…' }).click();
      await p.getByRole('button', { name: 'Restore to draft' }).click();
      await p.getByText(/no longer exists/).waitFor();
    },
  ],
  [
    'publish-dialog',
    '#admin',
    async (p) => {
      await p.getByRole('button', { name: 'Publish', exact: true }).click();
      await p.getByRole('heading', { name: 'Publish Ramadan specials' }).waitFor();
    },
  ],
  [
    'publish-too-few',
    '#publish-errors',
    async (p) => {
      await p.getByRole('button', { name: 'Publish', exact: true }).click();
      await p.getByRole('button', { name: 'Publish', exact: true }).last().click();
      await p.getByText(/fewer switched-on modules/).waitFor();
    },
  ],
  [
    'publish-changed',
    '#publish-changed',
    async (p) => {
      await p.getByRole('button', { name: 'Publish', exact: true }).click();
      await p.getByRole('button', { name: 'Publish', exact: true }).last().click();
      await p.getByText(/draft changed after you opened/).waitFor();
    },
  ],
  ['publish-nodraft', '#admin-nodraft', (p) => p.getByText(/Nothing to publish/).waitFor()],
  [
    'archive-dialog',
    '#admin',
    async (p) => {
      await p.getByRole('button', { name: 'Archive', exact: true }).click();
      await p.getByRole('heading', { name: 'Archive this page?' }).waitFor();
    },
  ],
  [
    'archive-bad-redirect',
    '#admin',
    async (p) => {
      await p.getByRole('button', { name: 'Archive', exact: true }).click();
      await p.getByLabel(/Send buyers to/).fill('//evil.test');
      await p.getByRole('button', { name: 'Archive page' }).click();
      await p.getByText(/Use a site path/).waitFor();
    },
  ],
  ['settings', '#settings', (p) => p.getByLabel('Page title').waitFor()],
  ['settings-pending', '#settings-pending', (p) => p.getByText(/wait for publishing/).waitFor()],
  [
    'settings-errors',
    '#settings-errors',
    async (p) => {
      await p.getByLabel('Page title').fill('');
      await p.getByLabel('Address').fill('home');
      await p.getByLabel('Search and share title').fill('x'.repeat(75));
      await p.getByRole('button', { name: 'Save to draft' }).click();
      await p.getByText('Enter a title.').waitFor();
    },
  ],
  ['settings-system', '#settings-system', (p) => p.getByLabel('Page title').waitFor()],
  [
    'settings-readonly',
    '#settings-readonly',
    (p) => p.getByText(/view this page but not change/).waitFor(),
  ],
];
const sectionOf = (p, name) =>
  p.getByRole('region', { name: 'Main' }).getByRole('listitem', { name, exact: true });
const lyShots = [
  ['ly', '#ly', (p) => p.getByRole('heading', { name: 'Deals and dates' }).waitFor()],
  [
    'ly-settings',
    '#ly',
    async (p) => {
      await sectionOf(p, 'Deals and dates')
        .getByRole('button', { name: /^Settings/ })
        .click();
      await p.getByText('Section title').first().waitFor();
    },
  ],
  [
    'ly-add-section',
    '#ly',
    async (p) => {
      await p.getByRole('button', { name: 'Add section' }).nth(2).click();
      await p.getByRole('menuitem', { name: 'Four columns' }).waitFor();
    },
  ],
  [
    'ly-add-module',
    '#ly',
    async (p) => {
      await sectionOf(p, 'Section 3').getByRole('button', { name: 'Add module' }).first().click();
      await p.getByRole('menuitem', { name: 'Image and text' }).waitFor();
    },
  ],
  [
    'ly-move-to',
    '#ly',
    async (p) => {
      await sectionOf(p, 'Section 2')
        .getByRole('button', { name: /^More actions for Text/ })
        .click();
      await p.getByRole('menuitem', { name: 'Move to…' }).click();
      await p.getByRole('heading', { name: /^Move Text to/ }).waitFor();
    },
  ],
  [
    'ly-stale',
    '#ly-stale',
    async (p) => {
      await sectionOf(p, 'Section 2')
        .getByRole('button', { name: /^Section actions/ })
        .click();
      await p.getByRole('menuitem', { name: 'Move up' }).click();
      await p.getByText(/layout changed since you opened it/).waitFor();
    },
  ],
  [
    'ly-undo',
    '#ly',
    async (p) => {
      await sectionOf(p, 'Section 2')
        .getByRole('button', { name: /^Section actions/ })
        .click();
      await p.getByRole('menuitem', { name: 'Move up' }).click();
      await p.getByRole('button', { name: /^Undo:/ }).waitFor();
    },
  ],
  [
    'ly-readonly',
    '#ly-readonly',
    (p) => p.getByRole('heading', { name: 'Deals and dates' }).waitFor(),
  ],
];
const all = process.env.LY_ONLY
  ? lyShots
  : process.env.NAV_ONLY
    ? navShots
    : process.env.SC_ONLY
      ? scShots
      : contentShots;
const only = process.env.SHOT_ONLY?.split(',');
const shots = only === undefined ? all : all.filter(([name]) => only.includes(name));
for (const scheme of process.env.SCHEMES?.split(',') ?? ['light', 'dark']) {
  for (const width of process.env.WIDTHS?.split(',').map(Number) ?? [1280, 768, 375]) {
    for (const [name, hash, ready] of shots) {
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
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: true });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
