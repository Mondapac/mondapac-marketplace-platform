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

const AREAS = [
  'people',
  'money',
  'delivery',
  'catalogue',
  'certification',
  'marketplace',
  'content',
];
const policy = {
  areas: AREAS.map((area) => ({
    area,
    enabled: true,
    risk: 'medium',
    reviewPermission: `system-requests.${area}.review`,
    version: 0,
    updatedAt: null,
    updatedBy: null,
  })),
  reviewDueDays: { reviewDueDays: 7, version: 0, updatedAt: null, updatedBy: null },
  reviewPolicy: { risk: 'high', reviewPermission: 'system-requests.policy.review' },
};
const activate = async (page) => {
  await page.getByRole('button', { name: 'Activate type' }).click();
};
const RULE = /New certificate types need a second admin/;
const toRule = (page) => page.getByRole('switch', { name: RULE }).scrollIntoViewIfNeeded();
const shots = [
  { name: 'rule-on-one-admin', view: 'rule-on', before: toRule },
  { name: 'rule-off-two-admins', view: 'rule-off', before: toRule },
  {
    name: 'rule-save',
    view: 'rule-on',
    before: async (page) => {
      await page.getByRole('switch', { name: RULE }).click();
      await page.getByRole('button', { name: 'Save change' }).click();
    },
  },
  { name: 'type-only-approver', view: 'stuck' },
  { name: 'type-self', view: 'self' },
  { name: 'activate', view: 'self', before: activate },
  {
    name: 'activate-code',
    view: 'self',
    before: async (page) => {
      await activate(page);
      await page.getByLabel('Reason (required)').fill('Three sellers asked for it.');
      await page.getByRole('button', { name: 'Activate', exact: true }).click();
      await page.getByRole('dialog', { name: 'Confirm it is you' }).waitFor();
    },
  },
  {
    name: 'activate-no-reason',
    view: 'self',
    before: async (page) => {
      await activate(page);
      await page.getByRole('button', { name: 'Activate', exact: true }).click();
    },
  },
  { name: 'reactivate', view: 'reactivation', before: activate },
];
const json = (status, body) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
});
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 375]) {
    for (const shot of shots) {
      const ctx = await browser.newContext({
        viewport: { width, height: 800 },
        colorScheme: scheme,
      });
      const page = await ctx.newPage();
      await page.route('**/api/**', (route) => {
        const url = route.request().url();
        if (url.includes('impact-count'))
          return route.fulfill(json(200, { products: 2, offers: 1, total: 3, complete: true }));
        if (url.includes('type-approval-rule'))
          return route.fulfill(
            json(200, {
              secondAdminRequired: shot.view !== 'rule-off',
              version: shot.view === 'rule-off' ? 1 : 0,
              updatedAt: shot.view === 'rule-off' ? '2026-12-24T01:00:00.000Z' : null,
              updatedBy: null,
            }),
          );
        if (url.includes('review-policy')) return route.fulfill(json(200, policy));
        return route.fulfill(
          json(403, {
            code: 'second-factor.required',
            details: { actionKey: 'certification.type.self-approve' },
          }),
        );
      });
      await page.goto(`http://localhost:${port}/?view=${shot.view}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      if (shot.view.startsWith('rule')) await page.getByRole('switch', { name: RULE }).waitFor();
      else
        await page
          .getByText(/3 published texts|you can activate|waiting for you/i)
          .first()
          .waitFor();
      if (shot.before) await shot.before(page);
      await page.waitForTimeout(250);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      if (over) console.log('horizontal overflow:', shot.name, width, scheme);
      await page.screenshot({
        path: join(out, `${shot.name}-${width}-${scheme}.jpg`),
        type: 'jpeg',
        quality: 70,
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
