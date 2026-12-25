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
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
});

async function fill(page) {
  await page.getByLabel('Code (required)').fill('organic');
  await page.getByLabel(/Certificate from an issuer/).check();
  await page.getByLabel('Name (required)').fill('Organic');
  await page
    .getByLabel('Description for customers (required)')
    .fill(
      'The seller holds an organic certificate from a certifying body that the platform has reviewed.',
    );
  await page.getByLabel(/Claim terms/).fill('organic\ncertified organic');
  await page.getByLabel(/^Reason/).fill('Customers keep asking for organic products.');
}

// ONLY=c1-edit,c2-detail and SIZES=375 take a part of the run.
const part = (name) => process.env[name]?.split(',') ?? null;
const allShots = [
  { name: 'n1-list', view: 'list' },
  { name: 'i1-no-issuer', view: 'no-issuer' },
  { name: 'i2-type-issuers', view: 'type-issuers' },
  { name: 'n2-new', view: 'new', before: fill },
  {
    name: 'n2-new-errors',
    view: 'new',
    before: async (page) => {
      await page.getByRole('button', { name: 'Review', exact: true }).click();
    },
  },
  {
    name: 'n3-review',
    view: 'new',
    before: async (page) => {
      await fill(page);
      await page.getByLabel(/Guide for the seller/).fill('Send every page of the certificate.');
      await page.getByRole('switch', { name: 'Needs an expiry date' }).click();
      await page.getByLabel(/Longest validity/).fill('12');
      await page.getByLabel(/Fewest days left/).fill('30');
      await page.getByRole('button', { name: 'Add check' }).click();
      await page.getByLabel('What to check').fill('The scope covers what the seller sells.');
      await page.getByRole('button', { name: 'Add requirement' }).click();
      await page.getByLabel('Title').fill('Farm or facility on the certificate');
      await page.getByLabel('Answer type').selectOption('short-text');
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await page.getByRole('button', { name: 'Review', exact: true }).click();
      await page.getByText(/37 published texts/).waitFor();
    },
    viewportOnly: true,
  },
  { name: 'n4-proposed-own', view: 'proposed' },
  { name: 'n4-proposed-other', view: 'proposed-other' },
  { name: 'c1-edit', view: 'edit' },
  { name: 'c2-detail', view: 'detail' },
  {
    name: 'c7-detail-preview',
    view: 'detail',
    before: async (page) => {
      await page.getByRole('button', { name: 'Preview as seller' }).click();
    },
    viewportOnly: true,
  },
  {
    name: 'c8-refused',
    view: 'edit',
    before: async (page) => {
      await page.route('**/api/certification/admin/types/*/revisions', (route) =>
        route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 422,
            code: 'type.revision-invalid',
            details: {
              issues: [{ path: 'content', code: 'type.review-check-text-invalid', check: 0 }],
            },
          }),
        }),
      );
      await page.getByLabel(/Longest validity/).fill('24');
      await page.getByLabel(/Fewest days left/).fill('60');
      await page.getByLabel(/Reminder days/).fill('60, 30');
      await page.getByLabel('Name', { exact: true }).first().fill('Halal food');
      await page.getByLabel('Claim terms', { exact: true }).first().fill('halal food');
      await page.getByRole('button', { name: 'Review changes' }).click();
      await page.getByRole('button', { name: 'Save the change' }).click();
      const why = page.getByText(/^Check 1:/);
      await why.waitFor();
      await page.waitForTimeout(100);
      const text = await why.boundingBox();
      const save = await page.getByRole('button', { name: 'Save the change' }).boundingBox();
      console.log('refusal in view:', text.y > 0 && text.y + text.height <= save.y);
    },
    viewportOnly: true,
  },
  {
    name: 'c3-requirement',
    view: 'edit',
    before: async (page) => {
      await page.getByRole('button', { name: 'Edit Stunning method' }).click();
    },
    viewportOnly: true,
  },
  {
    name: 'c4-preview',
    view: 'edit',
    before: async (page) => {
      await page.getByRole('button', { name: 'Preview as seller' }).click();
    },
    viewportOnly: true,
  },
  {
    name: 'c5-confirm',
    view: 'edit',
    before: async (page) => {
      await page.getByLabel(/Longest validity/).fill('24');
      await page.getByLabel(/Fewest days left/).fill('60');
      await page.getByRole('button', { name: 'Review changes' }).click();
    },
    viewportOnly: true,
  },
  {
    name: 'c6-errors',
    view: 'edit',
    before: async (page) => {
      await page.getByRole('button', { name: 'Add check' }).click();
      await page.getByLabel(/Reminder days/).fill('30, 30');
      await page.getByRole('button', { name: 'Review changes' }).click();
    },
  },
];
const shots = allShots.filter((shot) => part('ONLY')?.includes(shot.name) ?? true);
const sizes = part('SIZES')?.map(Number) ?? [1280, 768, 375];
for (const scheme of part('SCHEMES') ?? ['light', 'dark']) {
  for (const width of sizes) {
    for (const shot of shots) {
      const ctx = await browser.newContext({
        viewport: { width, height: shot.viewportOnly ? 900 : 900 },
        colorScheme: scheme,
        deviceScaleFactor: 2,
      });
      const page = await ctx.newPage();
      await page.route('**/api/catalog/admin/claim-terms/impact-count', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ products: 30, offers: 7, total: 37, complete: true }),
        }),
      );
      await page.goto(`http://localhost:${port}/?view=${shot.view}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.waitForSelector('main h1');
      if (shot.before) await shot.before(page);
      else if (shot.view.startsWith('proposed'))
        await page.getByText(/37 published texts/).waitFor();
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(shot.name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `${shot.name}-${width}-${scheme}.png`),
        fullPage: !shot.viewportOnly,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
