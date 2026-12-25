/* global document -- used inside page.evaluate, which runs in the browser */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { basename, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.argv[2] ?? join(here, 'out');
mkdirSync(out, { recursive: true });
if (!process.env.VITE_PATH) throw new Error('set VITE_PATH to the vite package folder');
const dist = process.env.SHOTS_DIST ?? join(here, 'dist');
execFileSync(
  'node',
  [join(process.env.VITE_PATH, 'bin/vite.js'), 'build', '--config', join(here, 'vite.config.mjs')],
  { stdio: 'ignore', env: { ...process.env, SHOTS_DIST: dist } },
);
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
};
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  // Next.js follows the font addresses of fonts.css; Vite with PostCSS leaves them as written.
  const file = path.endsWith('.woff2')
    ? join(here, '../../src/fonts/files', basename(path))
    : join(dist, path === '/' ? 'index.html' : path);
  if (!existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(0);
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch(
  process.env.CHROME ? { executablePath: process.env.CHROME } : {},
);
// name, query, width, theme. `ONLY=en` keeps the names that hold the text.
const LANGS = ['ar', 'hi', 'ru', 'el', 'zh', 'ja', 'ko'];
const shots = [
  ...['en', 'fa'].flatMap((lang) => [
    ...[375, 768, 1280].map((width) => [`${lang}-board-${width}`, `lang=${lang}`, width]),
    [`${lang}-board-1280-dark`, `lang=${lang}&theme=dark`, 1280],
    ...['auth', 'drawer', 'toast'].flatMap((page) => [
      [`${lang}-${page}-1280`, `lang=${lang}&page=${page}`, 1280],
      [`${lang}-${page}-375`, `lang=${lang}&page=${page}`, 375],
    ]),
  ]),
  ...LANGS.map((lang) => [`${lang}-board-1280`, `lang=${lang}`, 1280]),
].filter(([name]) => name.includes(process.env.ONLY ?? ''));
let failed = false;
for (const [name, query, width] of shots) {
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    reducedMotion: 'reduce',
  });
  const fonts = [];
  page.on('request', (request) => {
    if (request.url().endsWith('.woff2')) fonts.push(request.url().replace(/.*\/|-normal.*/g, ''));
  });
  page.on('pageerror', (error) => {
    failed = true;
    console.error(name, error.message);
  });
  await page.goto(`http://localhost:${server.address().port}/?${query}`);
  await page.waitForTimeout(250);
  await page.evaluate(() => document.fonts.ready);
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  if (over !== 0) failed = true;
  await page.screenshot({ path: join(out, `${name}.png`), fullPage: name.includes('board') });
  console.log(name, over === 0 ? 'fits' : `sideways scroll ${over}px`, fonts.sort().join(' '));
  await page.close();
}
await browser.close();
server.close();
process.exitCode = failed ? 1 : 0;
