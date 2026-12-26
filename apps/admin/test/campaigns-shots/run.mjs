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
const requireFrom = createRequire(import.meta.url);
const { chromium } = requireFrom(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch();
const still = async () => undefined;
const press = (name) => (page) => page.getByRole('button', { name }).first().click();
/** Adds a popup that the API then refuses: its reason must come into view, also on a phone. */
const refusedContent = async (page) => {
  await press('Choose site content…')(page);
  await page.getByRole('combobox', { name: /Popups/ }).click();
  await page.getByRole('option', { name: /Eid gifts/ }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Save site content' }).click();
  const reason = page.getByText(/“Eid gifts” was archived/);
  await reason.waitFor();
  await page.waitForTimeout(100);
  const covered = await reason.evaluate((node) => {
    const { left, top, height } = node.getBoundingClientRect();
    return !node.contains(globalThis.document.elementFromPoint(left + 4, top + height / 2));
  });
  if (covered) problems.push('the reason of a refused save is not in view');
};
const emailStep = (name, item) => async (page) => {
  await press(`Actions for ${name}`)(page);
  await page.getByRole('menuitem', { name: item }).click();
};
const otherLanguage = async (page) => {
  await emailStep('Last days for dates', 'Edit…')(page);
  await page.getByLabel('Language').selectOption('fa');
};
// name, scenario, text that says it is drawn, what to do then, whole page or the window only.
const views = [
  ['list', 'list', 'Ramadan 2027', still, true],
  ['list-viewer', 'viewer', 'Ramadan 2027', still, true],
  ['list-empty', 'empty', 'No campaigns yet', still, true],
  ['row-menu', 'list', 'Ramadan 2027', press('Actions for Spring baskets'), false],
  ['page', 'page', 'Goal and time', still, true],
  ['results-off', 'results-off', 'Where the orders came from', still, true],
  ['results-few', 'results-few', 'Not enough data yet', still, true],
  ['results-none', 'results-none', 'No orders yet', still, true],
  ['results-failed', 'results-failed', 'can’t be read right now', still, true],
  ['page-ended', 'ended', 'Goal and time', still, true],
  ['page-new', 'draft', 'Goal and time', still, true],
  ['schedule', 'draft', 'Goal and time', press('Schedule…'), false],
  ['end', 'page', 'Goal and time', press('End now…'), false],
  ['promotions', 'page', 'Goal and time', press('Choose promotions…'), false],
  ['link-menu', 'page', 'Instagram bio', press('Actions for Instagram bio'), false],
  ['link-add', 'page', 'Instagram bio', press('Add link…'), false],
  [
    'link-error',
    'page',
    'Instagram bio',
    async (page) => {
      await press('Add link…')(page);
      await page.getByRole('button', { name: 'Create link' }).click();
      await page.getByText('Use 3 to 40').waitFor();
    },
    false,
  ],
  ['partner-add', 'page', 'Instagram bio', press('Add partner…'), false],
  ['email-menu', 'page', 'Last days for dates', press('Actions for Last days for dates'), false],
  ['email-new', 'page', 'Last days for dates', press('Write email…'), false],
  ['email-edit-fa', 'page', 'Last days for dates', otherLanguage, false],
  [
    'email-schedule',
    'page',
    'Last days for dates',
    emailStep('Last days for dates', 'Schedule…'),
    false,
  ],
  [
    'email-missing',
    'page',
    'Last days for dates',
    emailStep('New sellers for Ramadan', 'Schedule…'),
    false,
  ],
  [
    'email-approve',
    'page',
    'Last days for dates',
    emailStep('Your iftar table this week', 'Read and approve…'),
    false,
  ],
  ['push', 'push', 'Fresh dates are in', still, true],
  ['push-new', 'push', 'Fresh dates are in', press('Write notification…'), false],
  ['push-edit', 'push', 'Fresh dates are in', emailStep('Fresh dates are in', 'Edit…'), false],
  [
    'push-schedule',
    'push',
    'Fresh dates are in',
    emailStep('Fresh dates are in', 'Schedule…'),
    false,
  ],
  [
    'push-approve',
    'push',
    'Fresh dates are in',
    async (page) => {
      await page
        .getByRole('button', { name: 'Actions for Ramadan starts on Monday, Phone notification' })
        .click();
      await page.getByRole('menuitem', { name: 'Read and approve…' }).click();
    },
    false,
  ],
  ['local', 'local', 'Goal and time', still, true],
  ['content', 'page', 'Goal and time', press('Choose site content…'), false],
  ['content-refused', 'refused', 'Goal and time', refusedContent, false],
  ['by-dates', 'dates', 'Goal and time', press('Choose site content…'), false],
  ['dates-ended', 'dates-ended', 'Goal and time', still, true],
  ['take-out', 'dates-ended', 'Goal and time', press('Take all content out…'), false],
  ['content-local', 'local', 'Goal and time', press('Choose site content…'), false],
  ['form', 'form', 'Suggested text', still, true],
  ['form-errors', 'form', 'Suggested text', press('Create draft'), true],
  ['form-edit', 'edit', 'Goal', still, true],
  ['calendar', 'calendar', 'Marketing calendar', still, true],
  ['dates', 'calendar', 'Marketing calendar', press(/^Confirm dates/), false],
  ['occasions', 'occasions', 'Lunar New Year', still, true],
  ['occasion-add', 'occasions', 'Lunar New Year', press('Add occasion'), false],
  ['occasion-edit', 'occasions', 'Lunar New Year', press('Edit Ramadan and Eid al-Fitr'), false],
  ['occasion-remove', 'occasions', 'Lunar New Year', press('Remove Mother’s Day…'), false],
];
const only = process.argv[3]?.split(',');
const page = await browser.newPage({ deviceScaleFactor: 1 });
const problems = [];
page.on('console', (message) => {
  if (message.type() === 'error') problems.push(message.text());
});
page.on('pageerror', (error) => problems.push(String(error)));
for (const [name, scenario, ready, act, whole] of views) {
  if (only !== undefined && !only.includes(name)) continue;
  for (const width of [1280, 768, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`http://localhost:${port}/?s=${scenario}`);
    await page.getByText(ready).first().waitFor();
    await act(page);
    const wide = await page.evaluate(
      () =>
        globalThis.document.documentElement.scrollWidth -
        globalThis.document.documentElement.clientWidth,
    );
    if (wide > 0) problems.push(`${name} at ${width}: ${wide}px wider than the window`);
    for (const scheme of ['light', 'dark']) {
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await page.waitForTimeout(250);
      await page.screenshot({ path: join(out, `${name}-${width}-${scheme}.png`), fullPage: whole });
    }
  }
}
await browser.close();
server.close();
if (problems.length > 0) {
  console.error([...new Set(problems)].join('\n'));
  process.exitCode = 1;
}
