import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// Screenshots of the "Adjust photo" dialog (photo studio 4a), not part of CI. From apps/seller:
//   VITE_PATH=<vite package> PLAYWRIGHT_PATH=<playwright package> node test/photo-edit-shots/run.mjs <out-dir>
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
  const f = join(dist, p === '/' ? 'index.html' : p);
  if (!existsSync(f)) {
    res.writeHead(404).end();
    return;
  }
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
}).listen(0);
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  // A built-in test camera, for the capture dialog.
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
for (const scheme of ['light', 'dark']) {
  for (const scenario of ['start', 'edited', 'hints', 'capture']) {
    for (const width of [1280, 375]) {
      const ctx = await browser.newContext({
        permissions: ['camera'],
        viewport: { width, height: width === 375 ? 800 : 900 },
        colorScheme: scheme,
      });
      const page = await ctx.newPage();
      await page.goto(
        `http://localhost:${port}/${scenario === 'hints' ? '?photo=poor' : scenario === 'capture' ? '?view=capture' : ''}`,
      );
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      if (scenario === 'capture') {
        await page.getByRole('button', { name: 'Take photo' }).waitFor();
        await page.waitForFunction(
          () => globalThis.document.querySelector('video')?.videoWidth > 0,
        );
      } else {
        await page.getByRole('button', { name: 'Turn right' }).waitFor();
        await page.getByText(/Size after your changes/).waitFor();
      }
      if (scenario === 'edited') {
        await page.getByRole('button', { name: 'Turn right' }).click();
        await page.getByLabel(/^Top/).fill('20');
        await page.getByLabel(/^Left/).fill('10');
        await page.getByLabel(/^Right/).fill('10');
      }
      if (scenario === 'hints') await page.getByText(/Too small/).waitFor();
      await page.waitForTimeout(200);
      await page.screenshot({ path: join(out, `edit-${scenario}-${width}-${scheme}.png`) });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
