#!/usr/bin/env node
// Takes the pictures of the guides from the running picture stack (stack.sh).
//
//   node apps/docs/pictures/shoot.mjs                    every picture
//   node apps/docs/pictures/shoot.mjs seller/orders      the ones whose name starts with this
//
// The pictures are listed in shots/*.mjs, one file for each guide. They are saved as WebP in
// apps/docs/src/assets/, all in the same size and the light theme.
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { freshCode } from '../../../scripts/ops-data/lib.mjs';
import { SCENARIO } from '../../../scripts/ops-data/scenarios/AU/index.mjs';
import { DOCS, REPO } from '../scripts/lib/repo.mjs';
import { PASSWORD } from './sample.mjs';

const ORIGINS = {
  seller: 'http://seller.localhost:3001',
  admin: 'http://admin.localhost:3002',
  web: 'http://storefront.localhost:3003',
};
const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const MAX_BYTES = 150_000;

const { chromium } = createRequire(join(REPO, 'packages/storefront-e2e/package.json'))(
  '@playwright/test',
);
const state = JSON.parse(readFileSync(join(REPO, '.local/ops-data/AU.json'), 'utf8'));
/** The email of a sample account: `kedron` (a store), `admin`, `reviewer`, or a buyer such as `alex`. */
function emailOf(app, who) {
  const list = app === 'seller' ? SCENARIO.sellers : SCENARIO.buyers;
  const email = app === 'admin' ? state[who]?.email : list.find((one) => one.key === who)?.email;
  if (!email) throw new Error(`No sample account "${who}" for ${app}`);
  return email;
}

async function settle(page) {
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
  await page.evaluate(() => globalThis.document.fonts.ready);
}

async function signIn(page, app, who) {
  await page.goto(`${ORIGINS[app]}${app === 'web' ? '/account' : '/sign-in'}`);
  const email = page.getByLabel(/email/i).first();
  await email.fill(emailOf(app, who));
  // The buyer site asks for an emailed code first; the samples log in with their password.
  if (app === 'web') await page.getByText('Use password instead').click();
  const password = page.locator('input[type=password]').first();
  if ((await email.inputValue()) === '') await email.fill(emailOf(app, who));
  await password.fill(PASSWORD);
  await password.press('Enter');
  if (app === 'admin') {
    const digit = page.getByRole('textbox', { name: /Digit 1 of 6/ });
    await digit.click();
    await page.keyboard.type(await freshCode(state[who].secret), { delay: 20 });
  }
  if (app === 'web') await settle(page);
  else await page.waitForURL((url) => !url.pathname.startsWith('/sign-in'));
}

/** Answers the cookie bar of the buyer site, so that it covers no picture. */
async function answerCookies(page) {
  await page.goto(ORIGINS.web);
  const answer = page.getByRole('button', { name: 'Necessary only' });
  await answer.click();
  await answer.waitFor({ state: 'hidden' });
}

async function save(page, shot) {
  const file = join(DOCS, 'src/assets', `${shot.name}.webp`);
  mkdirSync(dirname(file), { recursive: true });
  const target = shot.part ? page.locator(shot.part).first() : page;
  const png = await target.screenshot({ animations: 'disabled', caret: 'hide' });
  for (const quality of [88, 78, 68]) {
    const info = await sharp(png).webp({ quality }).toFile(file);
    if (info.size <= MAX_BYTES || quality === 68) {
      console.log(`${shot.name}: ${info.width}x${info.height}, ${Math.round(info.size / 1024)} KB`);
      return;
    }
  }
}

const { positionals } = parseArgs({ allowPositionals: true });
const folder = join(import.meta.dirname, 'shots');
const all = [];
for (const file of readdirSync(folder)
  .filter((name) => name.endsWith('.mjs'))
  .sort()) {
  all.push(...(await import(`./shots/${file}`)).shots);
}
const shots = all.filter(
  ({ name }) => positionals.length === 0 || positionals.some((start) => name.startsWith(start)),
);
if (shots.length === 0) throw new Error('No picture has that name (apps/docs/pictures/shots)');

// DOCS_BROWSER: the path of a Chrome or Chromium; unset, the Chrome installed on this machine.
const browser = await chromium.launch({
  ...(process.env.DOCS_BROWSER
    ? { executablePath: process.env.DOCS_BROWSER }
    : { channel: 'chrome' }),
  // Otherwise every seller picture carries the notice "Order sound is blocked by the browser".
  args: ['--autoplay-policy=no-user-gesture-required'],
});
const failed = [];
try {
  // One sign-in for each account and size, used by all of its pictures.
  const visits = Map.groupBy(
    shots,
    (shot) => `${shot.app}|${shot.as ?? ''}|${shot.phone ? 'phone' : 'desktop'}`,
  );
  for (const [key, list] of visits) {
    const [app, who, size] = key.split('|');
    const context = await browser.newContext({
      viewport: size === 'phone' ? PHONE : DESKTOP,
      deviceScaleFactor: size === 'phone' ? 2 : 1.5,
      colorScheme: 'light',
      reducedMotion: 'reduce',
      locale: 'en-AU',
      timezoneId: 'Australia/Brisbane',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    try {
      if (app === 'web') await answerCookies(page);
      if (who !== '') await signIn(page, app, who);
      for (const shot of list) {
        try {
          await page.goto(ORIGINS[app] + shot.path);
          await settle(page);
          await shot.steps?.(page);
          await settle(page);
          await save(page, shot);
        } catch (error) {
          failed.push(`${shot.name}: ${error.message.split('\n')[0]}`);
        }
      }
    } catch (error) {
      failed.push(`sign-in ${key}: ${error.message.split('\n')[0]}`);
    }
    await context.close();
  }
} finally {
  await browser.close();
}
if (failed.length > 0) {
  console.error(`Not taken:\n  ${failed.join('\n  ')}`);
  process.exit(1);
}
