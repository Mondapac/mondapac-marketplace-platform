// Shots of brands upgrade PR 3.2 (not part of CI): the Translations tab and its editor, the Search
// (SEO) tab, the point of the header picture, and the list's Translations column and filter. Build
// first with run.mjs (or `vite build --config vite.config.mjs`), then:
//   CHROME_PATH=<chrome binary, optional> node test/brands-shots/texts-shots.mjs <out-dir>
// The pictures are drawn as SVG by this server; the files are JPEG.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.argv[2] ?? join(here, 'out');
mkdirSync(out, { recursive: true });
const dist = join(here, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const logo = (color, text) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><circle cx="128" cy="100" r="70" fill="${color}"/>` +
  `<text x="128" y="215" text-anchor="middle" font-family="sans-serif" font-size="40" fill="${color}">${text}</text></svg>`;
const header =
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="200"><defs><linearGradient id="g">' +
  '<stop offset="0" stop-color="#c58b3c"/><stop offset="1" stop-color="#6b3f1d"/></linearGradient></defs>' +
  '<rect width="800" height="200" fill="url(#g)"/><circle cx="560" cy="80" r="46" fill="#f3dcae"/>' +
  '<circle cx="120" cy="150" r="24" fill="#8a5a2b"/></svg>';
const server = createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p.startsWith('/api/catalog/admin/brands/images/')) {
    const svg = p.endsWith('/h800')
      ? header
      : p.includes('000000000503')
        ? logo('#a3482a', 'Baraka')
        : logo('#1f7a4d', 'Al Noor');
    res.writeHead(200, { 'content-type': 'image/svg+xml' }).end(svg);
    return;
  }
  const f = join(dist, p === '/' || !extname(p) ? 'index.html' : p);
  if (!existsSync(f)) return res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' })
    .end(readFileSync(f));
}).listen(0);
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
);
const shot = async (name, query, width, scheme, act = async () => {}, full = true) => {
  const ctx = await browser.newContext({
    viewport: { width, height: width < 640 ? 800 : 900 },
    colorScheme: scheme,
  });
  const page = await ctx.newPage();
  await page.goto(`http://localhost:${port}/${query}`);
  await page.evaluate(
    (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
    scheme,
  );
  await page.getByRole('heading', { level: 1 }).waitFor();
  await page.waitForTimeout(400);
  await act(page);
  await page.waitForTimeout(400);
  const over = await page.evaluate(
    () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
  );
  console.log(name, width, scheme, 'horizontal overflow:', over);
  await page.screenshot({
    path: join(out, `${name}-${width}-${scheme}.jpg`),
    type: 'jpeg',
    quality: 70,
    fullPage: full,
  });
  await ctx.close();
};
const edit = (language) => (page) => page.getByRole('button', { name: `Edit ${language}` }).click();
const tab = '?view=page&pt=translations';
for (const scheme of ['light', 'dark']) {
  for (const width of [1280, 375]) {
    await shot('list', '', width, scheme, (page) =>
      page.getByText('Baraka Dates').first().waitFor(),
    );
    await shot('translations', tab, width, scheme, (page) =>
      page.getByRole('button', { name: /Turned off/ }).click(),
    );
    await shot('editor', tab, width, scheme, edit('Arabic'), false);
    await shot('seo', '?view=page&pt=seo', width, scheme, async (page) => {
      await page.getByLabel(/Search title/).fill('Al Noor Foods: dates and sweets from Sydney');
      await page.getByRole('switch', { name: /Hide from/ }).click();
    });
    await shot('focus', '?view=page&pt=logo', width, scheme, (page) =>
      page.getByRole('button', { name: /Important point/ }).focus(),
    );
  }
}
for (const width of [1280, 375]) {
  // A change of the source text, and a text typed on a phone with the page's Save in the panel.
  await shot(
    'source',
    tab,
    width,
    'light',
    async (page) => {
      await edit('English')(page);
      await page.getByRole('textbox', { name: /in English/ }).fill('Family-run maker of dates.');
    },
    false,
  );
  // The source text is not saved yet: «Still correct» waits, and a line says why.
  await shot(
    'source-unsaved',
    tab,
    width,
    'light',
    async (page) => {
      await edit('English')(page);
      await page.getByRole('textbox', { name: /in English/ }).fill('Family-run maker of dates.');
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      await edit('Arabic')(page);
    },
    false,
  );
  await shot('languages-failed', `${tab}&lang=none`, width, 'light');
  await shot(
    'filter',
    '',
    width,
    'light',
    async (page) => {
      await page.getByText('Baraka Dates').first().waitFor();
      await page.getByRole('button', { name: 'Filter', exact: true }).click();
      await page.getByLabel('Field').selectOption('missingLocale');
    },
    false,
  );
}
await browser.close();
server.close();
