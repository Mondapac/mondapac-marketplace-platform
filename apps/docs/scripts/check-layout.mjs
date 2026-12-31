#!/usr/bin/env node
// Opens every page of the built team edition in a browser, at the width of a desktop, a laptop,
// a small window and a phone, and fails when
//   - a page or a table scrolls sideways,
//   - a part of a diagram does not fit in it,
//   - a column is squeezed: its text runs over many lines while another column has room to spare,
//   - a column is too narrow to read, or breaks a short code name into three lines.
//
//   node scripts/check-layout.mjs [part of an address]     only the pages with it in their address
//
// Needs Chrome, or DOCS_BROWSER with the path of a Chromium.
/* global document, getComputedStyle -- the functions given to `evaluate` run in the page */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { chromium } from 'playwright';
import { ENGLISH, languageOf } from '../src/i18n.mjs';
import { DOCS } from './lib/repo.mjs';
import { siteServer } from './lib/site-server.mjs';

const WIDTHS = [1640, 1280, 1024, 390];
const TABS = 4;

const root = join(DOCS, 'dist', 'team');
if (!existsSync(join(root, 'index.html'))) {
  throw new Error('The site is not built. Run: pnpm --filter "@mondapac/docs..." build');
}
// A page without a translation is the English one inside another menu; that one is measured already.
const isEnglishAgain = (address) =>
  languageOf(address) !== ENGLISH &&
  /<main\b[^>]*\slang="en"/.test(readFileSync(join(root, address, 'index.html'), 'utf8'));

const addresses = readdirSync(root, { recursive: true })
  .filter((file) => file.endsWith('index.html'))
  .map(
    (file) =>
      `/${relative(root, dirname(join(root, file)))
        .split(sep)
        .join('/')}/`,
  )
  .map((address) => address.replace('//', '/'))
  .filter((address) => address.includes(process.argv[2] ?? ''))
  .filter((address) => !isEnglishAgain(address))
  .sort();
if (addresses.length === 0) throw new Error('No page has that address');

/** Runs in the page. Returns what is wrong with it at the width it has now. */
function problemsOfPage() {
  const LINES = 5;
  const SPARE = 100;
  const problems = [];
  const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  if (over > 1) problems.push(`the page scrolls sideways by ${over}px`);
  const content = document.querySelector('.sl-markdown-content');
  if (!content) return problems;
  const { left: start, right: edge } = content.getBoundingClientRect();

  for (const diagram of content.querySelectorAll('.mp-diagram')) {
    const name = `the diagram "${diagram.querySelector('figcaption')?.textContent.trim()}"`;
    const right = diagram.getBoundingClientRect().right;
    const part = [...diagram.querySelectorAll('*')].find((one) => {
      // Text for a screen reader only is one pixel wide, and an inline element has no box of its own.
      if (one.offsetWidth <= 1 || getComputedStyle(one).display === 'inline') return false;
      return one.getBoundingClientRect().right > right + 1 || one.scrollWidth > one.clientWidth + 4;
    });
    if (part) problems.push(`${name}: "${part.textContent.trim().slice(0, 40)}" does not fit`);
  }

  for (const table of content.querySelectorAll('table')) {
    const heads = [...table.querySelectorAll('th')].map((one) => one.textContent.trim());
    const name = `table "${heads.join(' | ')}"`;
    const out = Math.max(
      table.scrollWidth - table.clientWidth,
      Math.round(table.getBoundingClientRect().right - edge),
      Math.round(start - table.getBoundingClientRect().left),
    );
    if (out > 1) problems.push(`${name} is ${out}px wider than the page`);
    if (getComputedStyle(table.querySelector('td') ?? table).display === 'block') continue;

    const columns = heads.map(() => ({ width: 0, used: 0, lines: 0 }));
    for (const row of table.querySelectorAll('tr')) {
      [...row.children].forEach((cell, index) => {
        const column = columns[index];
        const style = getComputedStyle(cell);
        const text = document.createRange();
        text.selectNodeContents(cell);
        const box = text.getBoundingClientRect();
        const line = parseFloat(style.lineHeight) || 24;
        column.width =
          cell.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        column.used = Math.max(column.used, box.width);
        column.lines = Math.max(column.lines, Math.round(box.height / line));
      });
    }
    for (const code of table.querySelectorAll('td:first-child > code:first-child')) {
      const lines = code.getClientRects().length;
      if (lines > 2 && code.textContent.length <= 40)
        problems.push(`${name}: "${code.textContent}" breaks into ${lines} lines`);
    }
    columns.forEach((column, index) => {
      const spare = columns.findIndex((one, at) => at !== index && one.width - one.used > SPARE);
      if (column.lines >= LINES && spare >= 0) {
        problems.push(
          `${name}: "${heads[index]}" runs over ${column.lines} lines while "${heads[spare]}" has room to spare`,
        );
      } else if (column.lines >= LINES && column.width < 90) {
        problems.push(`${name}: "${heads[index]}" is only ${Math.round(column.width)}px wide`);
      }
    });
  }
  return [...new Set(problems)];
}

const server = siteServer(root);
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const browser = await chromium.launch(
  process.env.DOCS_BROWSER ? { executablePath: process.env.DOCS_BROWSER } : { channel: 'chrome' },
);
const found = [];
try {
  const queue = [...addresses];
  await Promise.all(
    Array.from({ length: TABS }, async () => {
      const tab = await browser.newPage();
      for (let address = queue.shift(); address; address = queue.shift()) {
        await tab.setViewportSize({ width: WIDTHS[0], height: 900 });
        await tab.goto(`http://127.0.0.1:${server.address().port}${address}`);
        await tab.evaluate(async () => {
          for (const one of document.querySelectorAll('.sl-markdown-content details'))
            one.open = true;
          await document.fonts.ready;
        });
        for (const width of WIDTHS) {
          await tab.setViewportSize({ width, height: 900 });
          for (const problem of await tab.evaluate(problemsOfPage))
            found.push(`${address} at ${width}px: ${problem}`);
        }
      }
    }),
  );
} finally {
  await browser.close();
  server.close();
}

if (found.length > 0) {
  console.error(`docs: ${found.length} layout problem(s):`);
  for (const one of found.sort()) console.error(`  ${one}`);
  process.exit(1);
}
console.log(`docs: the layout of ${addresses.length} pages is right at ${WIDTHS.join(', ')}px`);
