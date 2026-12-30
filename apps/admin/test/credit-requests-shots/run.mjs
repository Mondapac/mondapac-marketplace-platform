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
const FIRST = /^Actions for request for customer/;

// Each shot: what to do on the loaded list before the screenshot.
const steps = {
  list: async () => {},
  filter: async (page) => {
    await page.getByRole('button', { name: /^Filter/ }).click();
    await page.getByRole('dialog').waitFor();
  },
  actions: async (page) => {
    await page.getByRole('button', { name: FIRST }).first().click();
    await page.getByRole('menu').waitFor();
  },
  details: async (page) => {
    await page.getByRole('button', { name: FIRST }).nth(2).click();
    await page.getByRole('menuitem', { name: 'Details…' }).click();
    await page.getByRole('dialog', { name: /^Credit request/ }).waitFor();
  },
  'approve-empty': async (page) => {
    await page.getByRole('button', { name: FIRST }).first().click();
    await page.getByRole('menuitem', { name: 'Approve…' }).click();
    await page.getByRole('dialog', { name: /^Approve/ }).waitFor();
  },
  'approve-typed': async (page) => {
    await steps['approve-empty'](page);
    const dialog = page.getByRole('dialog', { name: /^Approve/ });
    const label = await dialog.locator('label').first().innerText();
    await dialog.getByRole('textbox').fill(label.replace(/^Type /, '').replace(/ to confirm$/, ''));
  },
  reject: async (page) => {
    await page.getByRole('button', { name: FIRST }).first().click();
    await page.getByRole('menuitem', { name: 'Reject…' }).click();
    const dialog = page.getByRole('dialog', { name: /^Reject/ });
    await dialog.waitFor();
    await dialog.getByLabel('Reason').selectOption('duplicate');
  },
};
const giveOpen = async (page) => {
  await page.getByRole('button', { name: 'Give credit' }).click();
  await page.getByRole('dialog', { name: 'Give credit' }).waitFor();
};
const giveFor = async (page, amount) => {
  await giveOpen(page);
  await page.getByRole('combobox', { name: 'Customer' }).click();
  await page.getByRole('option', { name: /Ada/ }).click();
  await page.getByLabel(/^Amount/).fill(amount);
  await page.getByLabel('Reason').selectOption('goodwill');
};
const giveSend = async (page, amount) => {
  await giveFor(page, amount);
  await page.getByRole('dialog').getByRole('button', { name: 'Give credit' }).click();
  await page.getByRole('button', { name: 'Give again' }).waitFor();
};
Object.assign(steps, {
  give: giveOpen,
  'give-customer': (page) => giveFor(page, '25'),
  'give-done': (page) => giveSend(page, '25'),
  'give-pending': (page) => giveSend(page, '90'),
});
const takeOpen = async (page) => {
  await page.getByRole('button', { name: FIRST }).nth(2).click();
  await page.getByRole('menuitem', { name: 'Take back credit…' }).click();
  await page.getByRole('dialog', { name: /^Take back credit/ }).waitFor();
  await page.getByLabel(/^Amount/).waitFor();
};
const takeFor = async (page, amount) => {
  await takeOpen(page);
  await page.getByLabel(/^Amount/).fill(amount);
  await page.getByLabel('Reason').selectOption('wrong-customer');
};
const queueAsk = async (page, kind) => {
  await page
    .getByRole('button', { name: /^Actions for take-back/ })
    .first()
    .click();
  await page.getByRole('menuitem', { name: kind }).click();
  await page.getByRole('dialog').waitFor();
};
Object.assign(steps, {
  'figures-failed': async () => {},
  'take-back': (page) => takeFor(page, '25'),
  'take-back-over': (page) => takeFor(page, '120'),
  'take-back-wrong': async (page) => {
    await takeFor(page, '900');
    await page.getByRole('button', { name: 'Take back credit', exact: true }).click();
  },
  'take-back-waits': async (page) => {
    await takeFor(page, '120');
    await page.getByRole('button', { name: /^Ask to take back/ }).click();
    await page.getByText('Sent for approval').waitFor();
  },
  customer: async () => {},
  'customer-take-back': async (page) => {
    await page.getByRole('button', { name: /^Actions for Invite reward/ }).click();
    await page.getByRole('menuitem', { name: 'Take back credit…' }).click();
    await page.getByRole('dialog', { name: /^Take back credit/ }).waitFor();
    await page.getByLabel(/^Amount/).fill('25');
    await page.getByLabel('Reason').selectOption('misuse');
  },
  'customer-waits': async (page) => {
    await steps['customer-take-back'](page);
    await page.getByLabel(/^Amount/).fill('120');
    await page.getByRole('button', { name: /^Ask to take back/ }).click();
    await page.getByText('Sent for approval').waitFor();
    await page.getByRole('button', { name: 'Close' }).click();
  },
  queue: async () => {},
  'queue-approve': (page) => queueAsk(page, 'Approve…'),
  'queue-reject': (page) => queueAsk(page, 'Reject…'),
});
/** The address of a shot: the queue is a page of its own. */
const addressOf = (name) =>
  name.startsWith('queue')
    ? '?queue'
    : name.startsWith('customer')
      ? '?customer'
      : name === 'figures-failed'
        ? '?figures=fail'
        : '';
const everywhere = [
  'list',
  'give',
  'give-customer',
  'give-pending',
  'take-back-over',
  'queue',
  'queue-approve',
  'customer',
  'customer-take-back',
];
// SHOTS=give,list WIDTHS=360 SCHEMES=light takes a part of them.
const part = (name, all) => process.env[name]?.split(',') ?? all;
for (const scheme of part('SCHEMES', ['light', 'dark'])) {
  for (const width of part('WIDTHS', ['1280', '768', '360']).map(Number)) {
    const names = part(
      'SHOTS',
      width >= 1280 ? Object.keys(steps) : [...everywhere, 'filter', 'actions'],
    );
    for (const name of names) {
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: scheme,
        deviceScaleFactor: 2,
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/${addressOf(name)}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.getByRole('table').first().waitFor();
      await steps[name](page);
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(out, `${name}-${width}-${scheme}.png`),
        fullPage: name === 'list' || name === 'queue',
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
