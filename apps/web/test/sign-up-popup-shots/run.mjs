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
/** The pictures as a designer who read the panel's guide makes them: 1200 x 1500 and 1920 x 720. */
const WORDS = {
  en: ['Fresh', 'every week', 'From local sellers'],
  fa: ['هر هفته', 'تازهٔ تازه', 'از فروشنده‌های محلی'],
};
function drawing(name) {
  const [, words, place] = /^\/art\/(en|fa|plain)-(side|top)\.svg$/.exec(name) ?? [];
  if (words === undefined) return null;
  const [w, h] = place === 'side' ? [1200, 1500] : [1920, 720];
  const [x, y] = place === 'side' ? [600, 520] : [960, 480];
  const leaves = Array.from({ length: 9 }, (_, n) => {
    const at = place === 'side' ? [130 * n + 80, 1240 + (n % 3) * 60] : [210 * n + 100, 690];
    return `<circle cx="${at[0]}" cy="${at[1]}" r="120" fill="${['#f2b632', '#d9572b', '#5fa845'][n % 3]}"/>`;
  }).join('');
  const lines = words === 'plain' ? [] : WORDS[words];
  const sizes = place === 'side' ? [170, 130, 72] : [150, 0, 96];
  const text = (
    place === 'side' ? lines : lines.length ? [`${lines[0]} ${lines[1]}`, '', lines[2]] : []
  )
    .map(
      (line, n) =>
        `<text x="${x}" y="${y + (place === 'side' ? n * 190 : n * 65) - (place === 'top' ? 130 : 0)}" font-size="${sizes[n]}">${line}</text>`,
    )
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="sans-serif" font-weight="700" text-anchor="middle" fill="#fff"><rect width="${w}" height="${h}" fill="#0b5f57"/>${leaves}${text}</svg>`;
}
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const art = drawing(path);
  if (art !== null) return void res.writeHead(200, { 'content-type': 'image/svg+xml' }).end(art);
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
  edited: async (page) => {
    await askCode(page);
    await page.getByRole('button', { name: 'Change email' }).click();
    await email(page).waitFor();
  },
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
  // The pictures (PR 1.4): both places, both looks, and every reason for the text look.
  ...[desk, phone, [1024, 768], [744, 1133]].map((at) => ['email', at, 'art=designed&providers']),
  ...[desk, phone].map((at) => ['email', at, 'art=picture-text']),
  ...[desk, phone].map((at) => ['email', at, 'rtl&art=designed']),
  ...['wrong', 'sending', 'edited'].map((step) => [step, phone, 'art=designed']),
  ['typing', [1024, 768], 'art=designed&keyboard=330'],
  // What the toolbars of a phone's browser leave.
  ['email', [390, 664], 'art=designed'],
  ['typing', phone, 'art=designed&keyboard=460'],
  ['code', desk, 'art=designed'],
  ['welcome', phone, 'art=designed'],
  ['email', small, 'art=designed'],
  ['email', [844, 390], 'art=designed'],
  ['email', [640, 400], 'art=designed&zoom'],
  ['email', phone, 'art=designed&large'],
  ['email', desk, 'art=broken'],
  ['email', phone, 'art=desktop-only'],
  // The first order discount (PR 3.1).
  ...[desk, phone, small].map((at) => ['email', at, 'offer']),
  ...[
    'offer&art=designed',
    'offer&art=picture-text',
    'offer&rtl&art=designed',
    'offer&rtl',
  ].flatMap((query) => [desk, phone].map((at) => ['email', at, query])),
  ['email', [195, 422], 'offer&zoom'],
  ['email', phone, 'offer&known'],
].filter(([, , query]) => query.includes(process.argv[3] ?? ''));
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
    const img = box?.querySelector('.pu-art img');
    const drawn = img?.getBoundingClientRect();
    return {
      art: drawn
        ? `${Math.round(drawn.width)}x${Math.round(drawn.height)} ${img.complete}`
        : 'text look',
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
  const name = `${step}-${query.replaceAll(/[&=]/g, '-')}-${width}${height === 664 ? '-toolbars' : ''}`;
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
