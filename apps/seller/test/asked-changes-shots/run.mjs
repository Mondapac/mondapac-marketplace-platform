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
const dist = process.env.SHOTS_DIST ?? join(here, 'dist');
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
const { chromium } = process.env.PLAYWRIGHT_PATH
  ? requireFrom(process.env.PLAYWRIGHT_PATH)
  : requireFrom('playwright');
const browser = await chromium.launch();
/** The registered name (sign-up 2.2): the answers of the API, and the seller's way to each state. */
const NAMES = 's=business&f=fresh&names';
const askName =
  (entityKind, ...then) =>
  async (page) => {
    const registerName = {
      name: entityKind === 'individual' ? 'RAHIMI, SARA' : 'RAHIMI FOODS PTY LTD',
      entityKind,
    };
    await page.route('**/my-file/**', (route) => {
      const confirms = route.request().url().includes('register-name');
      return route.fulfill({
        json: {
          version: 2,
          draftComplete: false,
          missing: [],
          registerName,
          ...(confirms ? { result: 'confirmed' } : { registerResult: 'matched' }),
        },
      });
    });
    await page.getByLabel('ABN').fill('51 824 753 556');
    await page.keyboard.press('Tab');
    for (const name of then) await page.getByRole('button', { name, exact: true }).click();
    await page.waitForTimeout(200);
  };
// name, address, whole page (the others show what is in view after the focus moved), what to do first
const views = [
  ['1-empty', 's=business&f=fresh', false],
  ['1-filled', 's=business&f=ready&invite', true],
  ['1-no-match', 's=business&f=half', false],
  ['1-name-ask', NAMES, true, askName('organisation')],
  ['1-name-person', NAMES, false, askName('individual')],
  ['1-name-yes', NAMES, false, askName('organisation', 'Yes, this is my business')],
  ['1-name-no', NAMES, false, askName('organisation', 'No')],
  [
    '1-name-differs',
    NAMES,
    false,
    askName('organisation', 'No', 'The ABN is right, the name is different'),
  ],
  ['1-name-unanswered', NAMES, false, askName('organisation', 'Save and continue')],
  ['2-store', 's=store&f=ready', false],
  ['3-first', 's=address&f=fresh', false],
  ['3-address', 's=address&f=ready', false],
  ['4-send', 's=review&f=ready', true],
  ['4-missing', 's=review&f=half', true],
  ['4-no-terms', 's=review&f=ready&noterms', false],
  ['sent', 's=review&f=waiting', true],
  ['sent-edit', 's=store&f=waiting', false],
  ['account', 's=hub&f=half', true],
  ['account-waiting', 's=hub&f=waiting', true],
  ['asked', 's=hub', true],
  ['asked-all-changed', 's=hub&done', true],
  ['fix-number', 's=business&fix=identifier', false],
  ['fix-address', 's=address&fix=address', false],
  ['fix-time', 's=address&fix=timezone', false],
  ['asked-send', 's=review', true],
].filter(([name]) => new RegExp(process.env.SHOTS_ONLY ?? '').test(name));
const sizes = process.env.SHOTS_WIDTHS?.split(',').map(Number) ?? [390, 900, 1280, 1509, 2560];
const looks = (process.env.SHOTS_LOOKS ?? 'light,dark,rtl').split(',');
for (const [width, look] of sizes.flatMap((width) => looks.map((look) => [width, look]))) {
  const scheme = look === 'dark' ? 'dark' : 'light';
  for (const [name, query, fullPage, drive] of views) {
    const ctx = await browser.newContext({
      viewport: { width, height: width < 760 ? 844 : 900 },
      colorScheme: scheme,
    });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/?${query}${look === 'rtl' ? '&dir=rtl' : ''}`);
    await page.evaluate(
      (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
      scheme,
    );
    await page.getByRole('heading', { level: 1 }).first().waitFor();
    await drive?.(page);
    await page.waitForTimeout(200);
    const seen = await page.evaluate(() => ({
      overflow: globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      focus: globalThis.document.activeElement?.getAttribute('name') ?? null,
    }));
    console.log(name, width, look, JSON.stringify(seen));
    await page.screenshot({
      path: join(out, `${width}-${look}-${name}.jpg`),
      type: 'jpeg',
      quality: 70,
      fullPage,
    });
    await ctx.close();
  }
}
await browser.close();
server.close();
