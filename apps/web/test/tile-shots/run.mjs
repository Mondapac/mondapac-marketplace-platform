import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// Photo studio 3j: product tiles with the Market's studio background on and off (not part of CI).
//   VITE_PATH=<vite folder> PW_PATH=<folder holding playwright> PHOTO=<studio.jpg> node run.mjs <out>
// BG (default FAF7F2) is the studio background of the "on" shot; PHOTO must be a square photo on it.
const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.argv[2] ?? join(here, 'out');
mkdirSync(out, { recursive: true });
const vitePath = process.env.VITE_PATH;
if (!vitePath) throw new Error('set VITE_PATH to the vite package folder');
const photo = process.env.PHOTO;
if (!photo) throw new Error('set PHOTO to a square studio photo (jpg)');
const bg = process.env.BG ?? 'FAF7F2';
execFileSync(
  'node',
  [join(vitePath, 'bin/vite.js'), 'build', '--config', join(here, 'vite.config.mjs')],
  {
    stdio: 'inherit',
    env: process.env,
  },
);
const dist = join(here, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/photo/studio') {
    return res.writeHead(200, { 'content-type': 'image/jpeg' }).end(readFileSync(photo));
  }
  const f = join(dist, p === '/' || !extname(p) ? 'index.html' : p);
  if (!existsSync(f)) return res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const { chromium } = createRequire(process.env.PW_PATH ?? import.meta.url)('playwright');
const browser = await chromium.launch();
for (const [name, query] of [
  ['studio-off', ''],
  ['studio-on', `?bg=${bg}`],
]) {
  for (const width of [1280, 390]) {
    const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 700 : 420 } });
    const page = await ctx.newPage();
    await page.goto(`http://localhost:${port}/${query}`);
    await page
      .locator('.tile .photo')
      .first()
      .evaluate((img) => img.decode());
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(out, `${name}-${width}.png`) });
    await ctx.close();
  }
}
await browser.close();
server.close();
