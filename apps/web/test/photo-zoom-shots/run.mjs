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
const photos = process.env.PHOTOS;
if (!photos) throw new Error('set PHOTOS to a folder with <name>-large.jpg and <name>-zoom.jpg');
execFileSync(
  'node',
  [join(vitePath, 'bin/vite.js'), 'build', '--config', join(here, 'vite.config.mjs')],
  { stdio: 'inherit', env: process.env },
);
const dist = join(here, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const m = /^\/photo\/([a-z]+)\/(large|zoom)$/.exec(p);
  if (m) {
    const f = join(photos, `${m[1]}-${m[2]}.jpg`);
    if (!existsSync(f)) return res.writeHead(404).end();
    return res.writeHead(200, { 'content-type': 'image/jpeg' }).end(readFileSync(f));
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
const shots = {
  gallery: async () => undefined,
  open: async (page) => {
    await page.getByRole('button', { name: 'Enlarge photo' }).click();
    await page.locator('dialog.gzoom img').evaluate((img) => img.decode());
  },
  zoomed: async (page) => {
    await page.getByRole('button', { name: 'Enlarge photo' }).click();
    const img = page.locator('dialog.gzoom img');
    await img.evaluate((el) => el.decode());
    const box = await img.boundingBox();
    // A click on the label area, a third of the way down.
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
  },
};
const widths = (process.env.WIDTHS ?? '1280,390').split(',').map(Number);
for (const [name, act] of Object.entries(shots)) {
  if (process.env.ONLY && process.env.ONLY !== name) continue;
  for (const dir of ['ltr', 'rtl']) {
    for (const width of widths) {
      const ctx = await browser.newContext({
        viewport: { width, height: width < 600 ? 780 : 820 },
      });
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/?dir=${dir}`);
      await page
        .locator('.gslide img')
        .first()
        .evaluate((img) => img.decode());
      await act(page);
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(out, `${name}-${width}-${dir}.png`) });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
