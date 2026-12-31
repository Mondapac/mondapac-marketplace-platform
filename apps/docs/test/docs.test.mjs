import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { contentPatterns, readAudience } from '../audience.mjs';
import { adminOnMarkedDatabase } from '../pictures/marked-database.mjs';
import { withSwitchesOn } from '../pictures/switches.mjs';
import { problemsOf, sourceProblem, unknownPending } from '../scripts/check-docs.mjs';
import { apiPages, typeOf } from '../scripts/lib/api-pages.mjs';
import {
  areaProblems,
  eventsIn,
  eventWords,
  subscriptionsIn,
} from '../scripts/lib/architecture.mjs';
import { readEnvExample } from '../scripts/lib/env-file.mjs';
import { markLeadIcons } from '../scripts/lib/lead-icons.mjs';
import { linkPictures } from '../scripts/lib/link-pictures.mjs';
import { keepLabels, keepNumbers } from '../scripts/lib/number-direction.mjs';
import { brokenLinks } from '../scripts/lib/links.mjs';
import { cellName, plain } from '../scripts/lib/markdown.mjs';
import { iconStyles, iconsIn, panelIcons } from '../scripts/lib/panel-icons.mjs';
import { commentOfKey } from '../scripts/lib/repo-pages.mjs';
import { REPO } from '../scripts/lib/repo.mjs';
import { touchedSources } from '../scripts/lib/sources.mjs';
import { routeOf } from '../scripts/lib/subjects.mjs';
import { labelTables } from '../scripts/lib/tables.mjs';
import { compareTranslations, fingerprint } from '../scripts/lib/translations.mjs';
import { outOfDate } from '../scripts/touched.mjs';
import { marked } from '../scripts/translations.mjs';
import { englishPath, languageOf, localPath } from '../src/i18n.mjs';
import { groupsWithPages } from '../src/nav/pages-in.mjs';

const change = (files, before = {}, after = {}) => ({
  files,
  before: (path) => before[path] ?? null,
  after: (path) => after[path] ?? null,
});

test('a source is touched by its file, by a pattern, and by its own part of a JSON file only', () => {
  const messages = 'apps/seller/messages/en.json';
  const texts = (orders, home) => ({
    [messages]: JSON.stringify({ orders: { title: orders }, home }),
  });
  const files = [messages, 'apps/seller/src/orders/board.tsx'];
  const given = change(files, texts('Orders', 'Home'), texts('Orders', 'Start'));
  const sources = [
    `${messages}#orders`,
    `${messages}#home`,
    'apps/seller/src/orders/*.tsx',
    'apps/admin/**',
  ];
  assert.deepEqual(touchedSources(sources, given), [
    `${messages}#home`,
    'apps/seller/src/orders/*.tsx',
  ]);
});

test('tests and translations never make a page out of date', () => {
  const files = ['apps/seller/src/a.spec.tsx', 'apps/seller/messages/fa.json'];
  assert.deepEqual(touchedSources(['apps/seller/**'], change(files)), []);
});

test('a page is out of date until it changes or its day is renewed', () => {
  const page = (reviewed) => ({ path: 'orders.md', data: { sources: ['src/a.ts'], reviewed } });
  const today = '2027-01-10';
  const found = outOfDate([page('2026-12-26')], change(['src/a.ts']), today);
  assert.deepEqual(found, [{ path: 'orders.md', touched: ['src/a.ts'] }]);
  assert.deepEqual(outOfDate([page('2026-12-26')], change(['src/a.ts', 'orders.md']), today), []);
  assert.deepEqual(outOfDate([page('2027-01-09')], change(['src/a.ts']), today), []);
  assert.deepEqual(outOfDate([page('2026-12-26')], change(['src/b.ts']), today), []);
});

test('every screen needs a page or a pending line, and a line that is no longer needed is named', () => {
  const page = {
    slug: 'seller/orders',
    path: 'orders.md',
    data: { reviewed: '2026-12-26', sources: ['package.json'], covers: ['seller:/orders'] },
  };
  const given = {
    pages: [page],
    known: new Set(['seller:/orders', 'seller:/offers']),
    pending: new Map([['seller:/offers', 'seller.txt']]),
    menu: new Set(['seller/orders']),
  };
  assert.deepEqual(problemsOf(given), []);
  const problems = (change) => problemsOf({ ...given, ...change }).join('\n');
  assert.match(problems({ pending: new Map() }), /seller:\/offers has no page/);
  assert.match(
    problems({ pending: new Map([...given.pending, ['seller:/orders', 'seller.txt']]) }),
    /has a page now/,
  );
  const early = { ...given, pending: new Map([...given.pending, ['seller:/new', 'seller.txt']]) };
  assert.deepEqual(problemsOf(early), []);
  assert.deepEqual(unknownPending(early), ['seller.txt: seller:/new']);
  assert.match(problems({ menu: new Set() }), /in no menu/);
  assert.match(
    problems({ pages: [{ ...page, data: { ...page.data, sources: ['no/such/file.ts'] } }] }),
    /does not exist/,
  );
  assert.match(
    problems({ pages: [{ ...page, data: { ...page.data, sources: ['package.json#nothing'] } }] }),
    /has no part/,
  );
  assert.match(
    problems({ pages: [{ ...page, data: { ...page.data, reviewed: undefined } }] }),
    /must be a day/,
  );
  assert.match(
    problems({ pages: [{ ...page, data: { ...page.data, reviewed: '2099-01-01' } }] }),
    /in the future/,
  );
});

test('a source that could never be touched is refused', () => {
  assert.match(sourceProblem('apps/docs/scripts'), /is a folder/);
  assert.equal(sourceProblem('apps/docs/scripts/**'), null);
  assert.match(sourceProblem('apps/seller/app/(shell)/orders/[sellerOrderId]/*'), /does not exist/);
});

test('a page file becomes the address a person opens', () => {
  assert.equal(routeOf('(shell)/orders/[sellerOrderId]/page.tsx'), '/orders/[sellerOrderId]');
  assert.equal(routeOf('(home)/page.tsx'), '/');
});

test('the public edition reads only the guides for sellers and buyers', () => {
  assert.deepEqual(contentPatterns('public'), [
    '*.{md,mdx}',
    'seller/**/*.{md,mdx}',
    'buyer/**/*.{md,mdx}',
    'fa/*.{md,mdx}',
    'fa/seller/**/*.{md,mdx}',
    'fa/buyer/**/*.{md,mdx}',
  ]);
  assert.throws(() => readAudience({}), /DOCS_AUDIENCE/);
});

test('a broken link and a missing part of a page are found', () => {
  const root = mkdtempSync(join(tmpdir(), 'docs-links-'));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  try {
    write(
      'index.html',
      '<a href="/a/">x</a><a href="/a/#two">x</a><a href="https://example.com/">x</a>',
    );
    write('a/index.html', '<h2 id="one">x</h2><a href="../">x</a>');
    assert.deepEqual(brokenLinks(root), ['/: /a/#two names a part that is not on the page']);
    write('a/index.html', '<h2 id="two">x</h2><a href="/admin/">x</a>');
    assert.deepEqual(brokenLinks(root), ['/a/: /admin/ leads nowhere']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('.env.example: a comment describes its variable, and lines that follow share it', () => {
  const found = readEnvExample(
    '# The port.\nPORT=3000\n\n# Two limits.\n# LIMIT_A=1\n# LIMIT_B=2\n\nALONE=\n',
  );
  assert.deepEqual(
    found.map((one) => [one.name, one.example, one.optional, one.description]),
    [
      ['PORT', '3000', false, 'The port.'],
      ['LIMIT_A', '1', true, 'Two limits.'],
      ['LIMIT_B', '2', true, 'Two limits.'],
      ['ALONE', '', false, ''],
    ],
  );
});

test('.env.example: a sentence that names a variable is not a variable', () => {
  const found = readEnvExample(
    '# Optional, the engine. Off unless\n# ALLOWED=true. The file must exist.\n# ENGINE=none\n# ALLOWED=false\n# KEY=key/<key id>\n',
  );
  assert.deepEqual(
    found.map((one) => [one.name, one.example, one.description]),
    [
      ['ENGINE', 'none', 'The engine. Off unless ALLOWED=true. The file must exist.'],
      ['ALLOWED', 'false', 'The engine. Off unless ALLOWED=true. The file must exist.'],
      ['KEY', 'key/<key id>', 'The engine. Off unless ALLOWED=true. The file must exist.'],
    ],
  );
});

test('text from the code cannot add HTML, links or table cells to a page', () => {
  assert.equal(plain('a <b> | [x](y) `c|d`'), 'a &lt;b> \\| \\[x\\](y) `c\\|d`');
});

test('a long name breaks only after a part of it', () => {
  assert.equal(cellName('A_B.c'), '<code>A&#95;<wbr>B.<wbr>c</code>');
});

test('every icon of the panels can stand in a page', () => {
  const source = readFileSync(join(REPO, 'packages/ui/src/icon/icon.tsx'), 'utf8');
  const list = source.slice(source.indexOf('const ICONS'), source.indexOf('satisfies Record'));
  const names = [...list.matchAll(/^ {2}'?([a-z][a-z-]*)'?: /gm)].map(([, name]) => name);
  assert.deepEqual([...panelIcons().keys()], names);
  assert.match(
    iconStyles(new Map([['x', '<path d="M1 1"/>']])),
    /^\.i-x \{\n {2}--icon: url\("data:/,
  );
  assert.deepEqual(iconsIn('- <i class="i-map-pin"></i> **Where:**'), ['map-pin']);
});

test('only an icon that opens a list item or a cell takes the place of the bullet', () => {
  const first = '<li><i class="i-map-pin"></i> <strong>Delivery</strong></li>';
  const cell = '<td align="left"> <i class="i-check"></i> Ready</td>';
  const inside = '<li>Select <i class="i-sliders"></i> <strong>Filter</strong></li>';
  assert.equal(markLeadIcons(first), first.replace('i-map-pin', 'i-map-pin lead'));
  assert.equal(markLeadIcons(cell), cell.replace('i-check', 'i-check lead'));
  assert.equal(markLeadIcons(inside), inside);
});

test('a picture that stands alone is a link to its own file, any other is left as it is', () => {
  const alone = '<p><img alt="The page" src="/_astro/a.webp" width="1280"></p>';
  assert.equal(
    linkPictures(alone),
    '<p><a class="picture" href="/_astro/a.webp"><img alt="The page" src="/_astro/a.webp" width="1280"></a></p>',
  );
  const inText = '<p>See <img src="/a.webp"> here</p>';
  assert.equal(linkPictures(inText), inText);
});

test('the comment above a permission is found, and only its own', () => {
  const source =
    "/** See it. */\nexport const A = definePermission('m', { key: 'm.a.view' });\nexport const B = definePermission('m', { key: 'm.b.view' });\n";
  assert.equal(commentOfKey(source, 'm.a.view'), 'See it.');
  assert.equal(commentOfKey(source, 'm.b.view'), '');
});

test('the API reference: one page for each module and caller, with fields and errors', () => {
  const operation = {
    tags: ['wallet'],
    summary: 'Issue credit',
    description: 'Needs a permission.',
    parameters: [
      { name: 'x-market-id', in: 'header', required: true },
      { name: 'q', in: 'query' },
    ],
    requestBody: {
      content: { 'application/json': { schema: { $ref: '#/components/schemas/Issue' } } },
    },
    responses: { 200: { description: '' }, 403: { description: 'access.denied' } },
  };
  const pages = apiPages({
    paths: {
      '/wallet/admin/credits': { post: operation },
      '/wallet/me': { get: { ...operation, summary: 'My credit' } },
    },
    components: {
      schemas: { Issue: { required: ['amount'], properties: { amount: { type: 'integer' } } } },
    },
  });
  assert.deepEqual(
    pages.map((one) => one.file),
    ['api/reference/wallet/admin.md', 'api/reference/wallet/site.md'],
  );
  assert.match(pages[0].text, /### Issue credit\n\n`POST \/wallet\/admin\/credits`/);
  assert.match(pages[0].text, /\| <code>amount<\/code> \| integer \| yes \|/);
  assert.match(pages[0].text, /\| 403 \| access\.denied \|/);
  assert.doesNotMatch(pages[0].text, /x-market-id/);
  assert.equal(typeOf({ type: 'array', items: { type: 'string' } }), 'list of string');
});

test('the switches of the picture stack still exist in the Market file, and only the copy changes', () => {
  const config = JSON.parse(readFileSync(join(REPO, 'config/markets/AU.json'), 'utf8'));
  const on = withSwitchesOn(config);
  assert.equal(on.loyalty.enabled, true);
  assert.throws(() => withSwitchesOn(config, ['loyalty.gone']), /not a switch/);
});

test('a table knows its kind, and each cell the name of its column', () => {
  const tableOf = (heads, cells) =>
    `<table><thead><tr>${heads.map((one) => `<th>${one}</th>`).join('')}</tr></thead>` +
    `<tbody><tr>${cells.map((one) => `<td>${one}</td>`).join('')}</tr></tbody></table>`;

  const wide = labelTables(
    tableOf(['Module', 'Tables', 'Uses <b>"it"</b>'], ['<code>cart</code>', '4', 'tax']),
  );
  assert.match(wide, /class="mp-table-wide" style="--mp-name:4"/);
  assert.match(wide, /<td role="cell" data-label="Tables">4<\/td>/);
  assert.match(wide, /data-label="Uses &quot;it&quot;">tax/);
  assert.match(wide, /<thead role="rowgroup"><tr role="row"><th role="columnheader">Module/);

  assert.match(
    labelTables(tableOf(['Name', 'Meaning'], ['<code>A</code>', 'b'])),
    /mp-table-names"/,
  );
  assert.match(labelTables(tableOf(['Status', 'When'], ['200', 'Done'])), /mp-table-plain"/);
  assert.equal(labelTables('<p>No table</p>'), '<p>No table</p>');
});

test('a long name may go to a new line only where a word of it starts', () => {
  assert.equal(cellName('priceBeforeTax'), '<code>price<wbr>Before<wbr>Tax</code>');
  assert.equal(cellName('a<wbr>'), '<code>a&lt;wbr></code>');
});

test('every module of the API has its place on the map of the modules', () => {
  assert.deepEqual(areaProblems(), []);
  const areas = [{ modules: { cart: '', gone: '' } }, { modules: { cart: '' } }];
  assert.deepEqual(areaProblems(['cart', 'tax'], areas), [
    'tax is in no area',
    'gone is no module',
    'cart is twice',
  ]);
});

test('the map of the events reads what a module listens to, also through a helper or a list', () => {
  const file = `
    import { OrderPaid, type OrderView, CardRefunded } from '../../../ordering';
    import { SpendCapReached as CapReached } from '../../../assistant/contracts/notice';
    subscription({ name: 'a', event: OrderPaid }), mail(CapReached)
    // CardRefunded is for later
    handle(event: DomainEvent)`;
  const events = eventsIn([
    ...['OrderPaid', 'CardRefunded', 'SpendCapReachedEvent'].map(
      (name) => `export const ${name} = defineEvent({ version: 1 });`,
    ),
    "export { SpendCapReachedEvent as SpendCapReached } from '../domain/events';",
  ]);
  assert.deepEqual(subscriptionsIn(file, events), ['OrderPaid', 'SpendCapReached']);
  assert.equal(eventWords('SeoIndexingChangedV2Event'), 'seo indexing changed');
});

test('a new page is in the menu of its folder without a line in a shared file', () => {
  const root = mkdtempSync(join(tmpdir(), 'docs-menu-'));
  try {
    const write = (name, top = '') => {
      mkdirSync(join(root, 'admin/sales'), { recursive: true });
      writeFileSync(join(root, 'admin/sales', name), `---\ntitle: A\n${top}---\n`);
    };
    write('refunds.md');
    write('orders.md');
    write('start.md', 'sidebar:\n  order: 1\n');
    const groups = [
      { label: 'Inbox', icon: 'inbox', folder: 'admin/inbox' },
      { label: 'Sales', icon: 'clipboard', folder: 'admin/sales' },
    ];
    assert.deepEqual(groupsWithPages(groups, root), [
      {
        label: 'Sales',
        icon: 'clipboard',
        items: ['admin/sales/start', 'admin/sales/orders', 'admin/sales/refunds'],
      },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the samples stop unless the API uses the marked database', async () => {
  const run = async ({
    marker = 'ops-test',
    stored = 1,
    url = 'postgresql://localhost/x',
    reviewer = true,
  }) => {
    const done = [];
    const db = {
      query: (sql, values) => {
        if (sql.includes('pg_db_role_setting')) {
          return Promise.resolve({
            rows: marker === null ? [] : [{ setconfig: [`mondapac.env=${marker}`] }],
          });
        }
        if (sql.includes('identity.sessions')) {
          assert.equal(values[0], 'admin@example.com');
          return Promise.resolve({ rowCount: stored });
        }
        return Promise.resolve({ rows: [{ at: new Date(0) }] });
      },
      end: () => Promise.resolve(done.push('closed')),
    };
    const state = {
      admin: { email: 'Admin@example.com', secret: 'x', accepted: true },
      reviewer: { accepted: reviewer },
    };
    const answer = adminOnMarkedDatabase(state, 'AU', {
      url,
      signIn: () => Promise.resolve(done.push('signed in') && 'session'),
      open: () => Promise.resolve(done.push('opened') && db),
    });
    return { done, answer: await answer.catch((error) => error) };
  };
  assert.deepEqual(await run({}), { done: ['opened', 'signed in', 'closed'], answer: 'session' });
  for (const marker of [null, 'pilot', 'other']) {
    const { done, answer } = await run({ marker });
    assert.ok(answer instanceof Error);
    assert.deepEqual(done, ['opened', 'closed']);
  }
  // Without the second admin the loader would invite one straight into DATABASE_URL.
  assert.deepEqual((await run({ reviewer: false })).done, []);
  const elsewhere = await run({ stored: 0 });
  assert.match(elsewhere.answer.message, /another database/);
  const remote = await run({ url: 'postgresql://db.example.com/x' });
  assert.match(remote.answer.message, /not at this machine/);
  assert.deepEqual(remote.done, []);
  // Every script that makes samples through the API asks first.
  const makers = ['admin-queues', 'admin-samples', 'busy-store', 'buyer-samples', 'courier-day'];
  for (const name of makers) {
    const script = readFileSync(join(REPO, `apps/docs/pictures/${name}.mjs`), 'utf8');
    assert.match(script, /await adminOnMarkedDatabase\(/, name);
  }
});

test('an address of a translation leads to its English page and back', () => {
  assert.equal(languageOf('/fa/seller/sales/orders/'), 'fa');
  assert.equal(languageOf('/seller/fa/'), 'en');
  assert.equal(englishPath('/fa/'), '/');
  assert.equal(englishPath('/fa/seller/sales/orders/'), '/seller/sales/orders/');
  assert.equal(localPath('/words/', 'fa'), '/fa/words/');
  assert.equal(localPath('/words/', 'en'), '/words/');
});

test('a translation is behind when its English page changes, and must have the same parts', () => {
  const page = (slug, body, data = {}) => ({
    slug,
    path: `${slug}.md`,
    data: { title: 'Orders', ...data },
    text: `---\ntitle: Orders\n---\n\n${body}\n`,
  });
  const english = page('seller/orders', '1. Open [stock](/seller/stock/#low).\n2. Select it.');
  const print = fingerprint(english);
  const compare = (translated, pages = [english]) =>
    compareTranslations({ pages, translated, language: 'fa', folders: ['seller'] });
  const persian = (body, data) => page('fa/seller/orders', body, { english: print, ...data });
  const good = '1. باز کنید: [موجودی](/fa/seller/stock/#کم).\n2. انتخاب کنید.';

  assert.deepEqual(compare([persian(good)]), { problems: [], behind: [], missing: [] });
  assert.deepEqual(compare([]).missing, ['seller/orders.md']);
  assert.match(compare([persian('1. یک مرحله')]).problems.join(), /1 steps.*2/);
  assert.match(compare([persian(good.replace('/fa/', '/'))]).problems.join(), /links/);
  assert.match(compare([persian(good, { offByDefault: {} })]).problems.join(), /offByDefault/);
  assert.match(compare([persian(good)], []).problems.join(), /gone or moved/);

  // A review of the English page changes nothing for the reader; a new step does.
  const reviewed = { ...english, data: { ...english.data, reviewed: '2027-01-01' } };
  assert.deepEqual(compare([persian(good)], [reviewed]).behind, []);
  const changed = page('seller/orders', '1. One.\n2. Two.\n3. Three.');
  assert.deepEqual(compare([persian(good)], [changed]), {
    problems: [],
    behind: ['fa/seller/orders.md'],
    missing: [],
  });
});

test('a corrected translation gets the fingerprint of its English page', () => {
  const text = '---\ntitle: الف\ndescription: ب\nsidebar:\n  order: 1\n---\n\nمتن\n';
  const once = marked(text, 'aaaaaaaaaaaa');
  assert.match(once, /^description: ب\nenglish: 'aaaaaaaaaaaa'\nsidebar:$/m);
  assert.equal(marked(once, 'bbbbbbbbbbbb'), once.replace(/a{12}/, 'b'.repeat(12)));
});

test('amounts keep their order on a page that reads from right to left', () => {
  const rtl = (text) => `<p>$5</p><main lang="fa" dir="rtl">${text}</main>`;
  const framed = (text) => `<bdi dir="ltr">${text}</bdi>`;
  assert.equal(
    keepNumbers(rtl('<p title="$9">از $1,250.50، با 15% یا 482 913.</p><code>$7</code>')),
    rtl(
      `<p title="$9">از ${framed('$1,250.50')}، با ${framed('15%')} یا ${framed('482 913')}.</p><code>$7</code>`,
    ),
  );
  for (const piece of [
    '/club',
    'MP-7K3D-9QXA',
    '(Pickup code)',
    '-$300',
    '− $8.00',
    '500 g',
    '1200 × 300',
  ])
    assert.equal(keepNumbers(rtl(`<p>از ${piece} است</p>`)), rtl(`<p>از ${framed(piece)} است</p>`));
  for (const plain of ['config/markets/AU.json', 'BAS', '(حدود 5)'])
    assert.equal(keepNumbers(rtl(plain)), rtl(plain));
  assert.equal(keepNumbers('<main dir="ltr"><p>$5</p></main>'), '<main dir="ltr"><p>$5</p></main>');
});

test('a Persian label that begins with an English name stays a Persian label', () => {
  const page = (label, dir = 'rtl') => `<html lang="fa" dir="${dir}"><a><span>${label}</span></a>`;
  assert.equal(keepLabels(page('Mondapac چیست')), page('\u200fMondapac چیست'));
  for (const same of [page('What is Mondapac?'), page('سبد خرید'), page('Mondapac چیست', 'ltr')])
    assert.equal(keepLabels(same), same);
});
