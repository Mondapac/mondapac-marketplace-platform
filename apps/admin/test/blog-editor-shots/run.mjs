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
execFileSync(
  'node',
  [join(vitePath, 'bin/vite.js'), 'build', '--config', join(here, 'vite.config.mjs')],
  { stdio: 'inherit', env: process.env },
);
const dist = join(here, 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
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
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const port = server.address().port;
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch();

const title = (page) => page.getByLabel('Title', { exact: true }).waitFor();
// Each shot: the page query, then what to do before the screenshot.
const shots = {
  dialog: [
    '?view=dialog',
    async (page) => {
      await page.getByRole('button', { name: 'New post' }).click();
      await page.getByRole('option', { name: 'Recipes › Ramadan' }).waitFor({ state: 'attached' });
      await page.getByLabel('Title').fill('Slow-roast lamb shoulder for Eid');
    },
  ],
  editor: ['', title],
  tags: [
    '',
    async (page) => {
      await title(page);
      const box = page.getByRole('combobox', { name: /^Tags/ });
      await box.click();
      await box.fill('lam');
      await page.getByRole('listbox').waitFor();
    },
  ],
  similar: [
    '',
    async (page) => {
      await title(page);
      const box = page.getByRole('combobox', { name: /^Tags/ });
      await box.click();
      await box.fill('lambs');
      await box.press('Enter');
      await page.getByRole('group', { name: 'Similar tags' }).waitFor();
    },
  ],
  seo: [
    '',
    async (page) => {
      await title(page);
      const wide = page.viewportSize().width >= 768;
      if (wide) await page.getByRole('tab', { name: 'SEO' }).click();
      else
        await page
          .getByRole('navigation', { name: 'Editor sections' })
          .getByRole('button', { name: 'SEO' })
          .click();
    },
  ],
  post: [
    '',
    async (page) => {
      await title(page);
      await page
        .getByRole('navigation', { name: 'Editor sections' })
        .getByRole('button', { name: 'Post' })
        .click();
    },
  ],
  template: ['?fresh', title],
  // Preview (PR 4.5): a button from sm up; on a phone an item of the More actions menu.
  menu: [
    '',
    async (page) => {
      await title(page);
      if (page.viewportSize().width >= 640) return;
      await page.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('menuitem', { name: 'Preview' }).waitFor();
    },
  ],
  unsaved: [
    '',
    async (page) => {
      await title(page);
      await page
        .getByLabel('Title', { exact: true })
        .fill('Slow-roast lamb shoulder for Eid lunch');
      await page.getByRole('region', { name: 'Unsaved changes' }).waitFor();
    },
  ],
  error: [
    '',
    async (page) => {
      await title(page);
      await page.getByLabel('Title', { exact: true }).fill('Slow-roast lamb for Eid');
      await page.getByRole('button', { name: 'Save draft' }).click();
      await page.getByText('Some fields are not valid').waitFor();
      await page.waitForTimeout(300);
      // Where the refused field, its error line and the save bar are, and what has focus.
      const at = await page.evaluate(() => {
        const doc = globalThis.document;
        const box = (el) =>
          el
            ? Math.round(el.getBoundingClientRect().top) +
              '-' +
              Math.round(el.getBoundingClientRect().bottom)
            : 'none';
        const field = doc.querySelector('[aria-invalid="true"]');
        const error = [...doc.querySelectorAll('p')].find(
          (p) => p.textContent === 'This value is not valid.',
        );
        const bar = doc.querySelector('[role="region"][aria-label="Unsaved changes"]');
        return {
          focus: doc.activeElement === field,
          field: box(field),
          error: box(error),
          bar: box(bar),
          height: globalThis.innerHeight,
        };
      });
      console.log('error placement', JSON.stringify(at));
    },
  ],
  scrolled: [
    '',
    async (page) => {
      await title(page);
      await page.mouse.wheel(0, 900);
    },
  ],
  // Blocks v2 (PR 3.2): card blocks, Add block menu, the "/" menu and Delete with Undo.
  blocks: [
    '?blocks',
    async (page) => {
      await title(page);
      await page.getByText('Sangak bread').first().waitFor();
    },
  ],
  add: [
    '?blocks',
    async (page) => {
      await title(page);
      const add = page.getByRole('button', { name: 'Add block after block 3' });
      await add.focus();
      await add.click();
      await page.getByRole('menu').waitFor();
    },
  ],
  slash: [
    '?blocks',
    async (page) => {
      await title(page);
      await page.getByRole('button', { name: 'Add block after block 3' }).click();
      await page.getByRole('menuitem', { name: 'Paragraph' }).click();
      const field = page
        .getByRole('listitem', { name: 'Block 4: Paragraph' })
        .getByRole('combobox');
      await field.fill('/');
      await field.press('ArrowDown');
      await page.getByRole('listbox', { name: 'Block types' }).waitFor();
    },
  ],
  deleted: [
    '?blocks',
    async (page) => {
      await title(page);
      await page.getByRole('button', { name: 'Delete block 4' }).click();
      await page
        .getByRole('region', { name: 'Action notifications' })
        .getByText('Block deleted')
        .waitFor();
    },
  ],
  // PR 3.3: autosave states (sample 6b), Before review, Links and History.
  saved: ['?auto&put=ok', (page) => typeAndWait(page, 'Saved just now')],
  failed: ['?auto&put=fail', (page) => typeAndWait(page, 'Try again')],
  conflict: ['?auto&put=conflict', (page) => typeAndWait(page, 'Keep mine as a new draft')],
  fix: ['?auto&put=invalid', (page) => typeAndWait(page, 'Fix 1 field to save')],
  typing: [
    '?auto&put=ok',
    async (page) => {
      await title(page);
      await page.getByLabel('Title', { exact: true }).fill('Slow-roast lamb shoulder, Eid');
      await page.getByText('Unsaved changes', { exact: true }).first().waitFor();
    },
  ],
  offline: [
    '?auto&put=offline',
    async (page) => {
      await page.context().setOffline(true);
      await typeAndWait(page, 'Offline · Saved in this browser');
    },
  ],
  restore: [
    '?auto&put=ok',
    async (page) => {
      await title(page);
      await page.getByText('Restore unsaved text?').waitFor();
    },
  ],
  review: [
    '?auto&put=ok',
    async (page) => {
      await title(page);
      await sideTab(page, 'Post');
      await page.getByText('Done: Title and excerpt').waitFor();
      await page.getByText('Done: Title and excerpt').scrollIntoViewIfNeeded();
    },
  ],
  links: [
    '?auto&blocks',
    async (page) => {
      await title(page);
      await sideTab(page, 'Links');
      await page.getByText(/of 30 links/u).waitFor();
      await page.waitForTimeout(500);
    },
  ],
  history: [
    '?auto',
    async (page) => {
      await title(page);
      await sideTab(page, 'History');
      await page.getByRole('button', { name: /Version 2/u }).click();
      await page.getByText(/Add what to order/u).waitFor();
    },
  ],
};
/** Types into the title and waits for the autosave to answer (10 s after typing stops). */
async function typeAndWait(page, text) {
  await title(page);
  await page.getByLabel('Title', { exact: true }).fill('Slow-roast lamb shoulder for Eid lunch');
  await page.getByText(text, { exact: true }).first().waitFor({ timeout: 20_000 });
}
async function sideTab(page, name) {
  if (page.viewportSize().width >= 768) await page.getByRole('tab', { name }).click();
  else
    await page
      .getByRole('navigation', { name: 'Editor sections' })
      .getByRole('button', { name })
      .click();
}
const only = process.env.SHOTS?.split(',');
const wideOnly = ['tags', 'similar'];
const phoneOnly = ['post'];
for (const scheme of ['light', 'dark']) {
  for (const [width, height] of [
    [1280, 900],
    [1280, 720],
    // A tablet (blog upgrade 3.3 review): the side column beside the text at 820 px.
    [820, 1180],
    [375, 900],
  ]) {
    for (const [name, [query, act]] of Object.entries(shots)) {
      if (only !== undefined && !only.includes(name)) continue;
      if (width < 768 && wideOnly.includes(name)) continue;
      if (width >= 768 && phoneOnly.includes(name)) continue;
      const ctx = await browser.newContext({
        viewport: { width, height },
        colorScheme: scheme,
        deviceScaleFactor: 1,
        // A phone is touch: the block bars and Add block always show there.
        isMobile: width < 768,
        hasTouch: width < 768,
      });
      if (name === 'restore') {
        // Text typed in this browser after the server's last save, as after a crash.
        await ctx.addInitScript((key) => {
          globalThis.localStorage.setItem(
            key,
            JSON.stringify({
              content: {
                title: 'Slow-roast lamb shoulder for Eid (typed offline)',
                excerpt: '',
                body: [],
                coverImageId: null,
                coverAlt: null,
                seoTitle: null,
                seoDescription: null,
                authorDisplay: null,
                categoryId: null,
                tagIds: [],
                links: [],
                event: null,
              },
              slug: 'slow-roast-lamb-shoulder-for-eid',
              base: 7,
              at: Date.parse('2026-12-23T06:00:00Z'),
            }),
          );
        }, 'mondapac.blog.draft.0190a000-0000-7000-8000-000000000001');
      }
      const page = await ctx.newPage();
      await page.goto(`http://localhost:${port}/${query}`);
      await page.evaluate(
        (s) => globalThis.document.documentElement.setAttribute('data-theme', s),
        scheme,
      );
      await act(page);
      await page.waitForTimeout(300);
      const over = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      );
      console.log(name, width, scheme, 'horizontal overflow:', over);
      await page.screenshot({
        path: join(
          out,
          `${name}-${width}${height === 900 || width === 820 ? '' : `x${height}`}-${scheme}.png`,
        ),
        fullPage: ![
          'dialog',
          'scrolled',
          'unsaved',
          'error',
          'add',
          'slash',
          'deleted',
          'saved',
          'failed',
          'conflict',
          'fix',
          'typing',
          'offline',
          'restore',
        ].includes(name),
      });
      await ctx.close();
    }
  }
}
await browser.close();
server.close();
