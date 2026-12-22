// Screenshots of buyer assistant stage 3 (photo of a list), for review; not part of CI.
// VITE_PATH=<vite folder> [CHROME_PATH=...] node test/list-photo-shots/run.mjs [outDir]
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.argv[2] ?? join(here, 'out');
mkdirSync(out, { recursive: true });
const vitePath = process.env.VITE_PATH;
if (!vitePath) throw new Error('set VITE_PATH');
execFileSync(
  'node',
  [join(vitePath, 'bin/vite.js'), 'build', '--config', join(here, 'vite.config.mjs')],
  { stdio: 'inherit', env: process.env },
);
// The harness stubs the shrinking and the read: any file stands in for the photo.
const picked = join(tmpdir(), 'list-photo-picked.jpg');
writeFileSync(picked, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
const dist = join(here, 'dist');
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
};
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
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
for (const v of ['open', 'check', 'empty']) {
  for (const width of [1280, 375]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 800 },
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/?v=${v === 'empty' ? 'empty' : 'check'}`);
    await page.getByRole('button', { name: 'Ask the assistant' }).click();
    if (v !== 'open') {
      await page.locator('[data-as=photo-input]').setInputFiles(picked);
      if (v === 'check') {
        await page.getByRole('group', { name: 'This is how I read your list' }).waitFor();
        await page.getByRole('textbox', { name: 'Line 3', exact: true }).fill('2 l milk');
      } else await page.getByRole('alert').waitFor();
    }
    await page.evaluate(() => globalThis.document.fonts.ready);
    await page.waitForTimeout(300);
    if (v === 'check') {
      await page.evaluate(() => {
        const log = globalThis.document.querySelector('.aslog');
        const card = globalThis.document.querySelector('.aslist');
        if (log && card) log.scrollTop = card.offsetTop - 40;
      });
    }
    await page.screenshot({ path: join(out, `${v}-${width}.png`) });
    await ctx.close();
  }
}
await browser.close();
server.close();
