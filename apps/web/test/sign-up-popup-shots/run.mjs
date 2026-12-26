// See README.md.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const requireFrom = createRequire(import.meta.url);
const sharp = requireFrom(process.env.SHARP_PATH ?? 'sharp');
const { chromium } = requireFrom(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.argv[2];
if (!out || !process.env.VITE_PATH) throw new Error('give an out-dir and set VITE_PATH');
mkdirSync(out, { recursive: true });
const dist = mkdtempSync(join(tmpdir(), 'sign-up-popup-shots-'));
execFileSync(
  'node',
  [
    join(process.env.VITE_PATH, 'bin/vite.js'),
    'build',
    '--logLevel',
    'error',
    '--config',
    join(here, 'vite.config.mjs'),
  ],
  { stdio: 'inherit', env: { ...process.env, SHOTS_DIST: dist } },
);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const file = join(dist, extname(path) ? path : 'index.html');
  if (!existsSync(file)) return void res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' })
    .end(readFileSync(file));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ executablePath: process.env.CHROME });

const email = (page) => page.locator('.pu-dialog input[name="email"]');
const askCode = async (page) => {
  await email(page).fill('jo@example.com');
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await page.locator('.pu-dialog .ac-code input').first().waitFor();
};
const type = (digits) => async (page) => {
  await askCode(page);
  await page.locator('.pu-dialog .ac-code input').first().click();
  await page.keyboard.type(digits);
  await page.waitForTimeout(300);
};
const steps = {
  email: async () => undefined,
  typing: async (page) => {
    await email(page).click();
    await page.waitForTimeout(400);
  },
  wrong: async (page) => {
    await email(page).fill('jo');
    await page.getByRole('button', { name: 'Email me a code' }).click();
    await page.waitForTimeout(700);
  },
  sending: async (page) => {
    await email(page).fill('jo@example.com');
    await page.getByRole('button', { name: 'Email me a code' }).click();
  },
  code: askCode,
  resend: async (page) => {
    await askCode(page);
    await page.waitForTimeout(2300);
    await page.getByRole('button', { name: 'Send a new code' }).click();
    await page.waitForTimeout(600);
  },
  invalid: type('111111'),
  locked: type('222222'),
  welcome: type('123456'),
  done: async (page) => {
    await type('123456')(page);
    await page.locator('.pu-dialog button[type="submit"]').click();
    await page.waitForTimeout(500);
  },
};
const phone = [390, 844];
const small = [320, 568];
const desk = [1280, 800];
const shots = [
  ...['email', 'wrong', 'sending', 'code', 'resend', 'invalid', 'locked', 'welcome', 'done'].map(
    (step) => [step, phone, 'providers'],
  ),
  ...['email', 'code', 'welcome'].map((step) => [step, desk, 'providers']),
  ...['email', 'typing', 'wrong', 'code', 'invalid', 'welcome'].map((step) => [
    step,
    small,
    'keyboard=290',
  ]),
  ['typing', [844, 390], 'keyboard=200'],
  ['typing', [1024, 768], 'keyboard=400'],
  ['email', phone, 'known'],
  ...['email', 'code', 'welcome'].map((step) => [step, phone, 'rtl']),
  // 1280 wide at 200%, and a phone at 200%.
  ['email', [640, 400], 'providers&zoom'],
  ['code', [640, 400], 'zoom'],
  ['email', [195, 422], 'zoom'],
];
async function shoot([step, [width, height], query]) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: query.includes('zoom') ? 2 : 1.5,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/?${query}`);
  await page.locator('.pu-dialog').waitFor();
  await steps[step](page);
  await page.evaluate(() => globalThis.document.fonts.ready);
  const facts = await page.evaluate(() => {
    const { document, innerWidth, innerHeight, visualViewport } = globalThis;
    const box = document.querySelector('.pu-dialog');
    const scroll = document.querySelector('.pu-scroll');
    const rect = box?.getBoundingClientRect();
    const focus = document.activeElement;
    return {
      overflowX:
        document.documentElement.scrollWidth > innerWidth ||
        (scroll !== null && scroll.scrollWidth > scroll.clientWidth),
      top: rect && Math.round(rect.top),
      height: rect && Math.round((rect.height / visualViewport.height) * 100) + '%',
      bottom: rect && Math.round(rect.bottom),
      visible: Math.round(visualViewport.height),
      window: innerHeight,
      focus: focus?.tagName + ' ' + (focus?.textContent ?? '').slice(0, 30),
    };
  });
  const name = `${step}-${query.replaceAll(/[&=]/g, '-')}-${width}`;
  console.log(name, JSON.stringify(facts));
  const room = await page.evaluate(() => globalThis.visualViewport.height);
  const picture = await page.screenshot();
  // The part a keyboard covers is drawn grey.
  const scale = query.includes('zoom') ? 2 : 1.5;
  const covered = Math.round((height - room) * scale);
  const image = sharp(picture);
  await (
    covered > 0
      ? image.composite([
          {
            input: {
              create: {
                width: Math.round(width * scale),
                height: covered,
                channels: 3,
                background: '#9aa3ad',
              },
            },
            left: 0,
            top: Math.round(height * scale) - covered,
          },
        ])
      : image
  )
    .webp({ quality: 80 })
    .toFile(join(out, `${name}.webp`));
  await context.close();
}
for (let at = 0; at < shots.length; at += 4) await Promise.all(shots.slice(at, at + 4).map(shoot));
await browser.close();
server.close();
