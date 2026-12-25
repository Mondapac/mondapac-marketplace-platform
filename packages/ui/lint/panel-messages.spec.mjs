import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Loaded with require, as in panel-boundaries.spec.mjs: the script lives outside packages/ui.
const { checkPanelMessages } = createRequire(import.meta.url)(
  '../../../scripts/check-panel-messages.mjs',
);
let dir;
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

const MESSAGES = {
  route: { error: 'Something went wrong' },
  nav: { home: 'Home' },
  orders: {
    title: 'Orders',
    status: { new: 'New', late: 'Late' },
    long: 'x'.repeat(9000),
  },
  sellers: { title: 'Sellers', address: { line1: 'Street' } },
};
const layout = (folder) => `<RouteTexts folder="${folder}">{children}</RouteTexts>`;

/** A small panel: one orders page whose client component is `list`, with the given lists. */
function panel(list, table = { '(shell)/orders': ['orders.title'] }, more = {}) {
  dir = mkdtempSync(path.join(tmpdir(), 'panel-messages-'));
  const files = {
    'messages/en.json': JSON.stringify(MESSAGES),
    'src/i18n/route-texts.json': JSON.stringify({ '': ['route'], '(shell)': ['nav'], ...table }),
    'app/layout.tsx': "const messages = await textsOf('');",
    'app/error.tsx': "'use client';\nconst t = useTranslations('route');\nt('error');",
    'app/(shell)/layout.tsx': layout('(shell)'),
    'app/(shell)/page.tsx': "import { Home } from '../../src/home.tsx';",
    'src/home.tsx':
      "'use client';\nexport function Home() { return useTranslations('nav')('home'); }",
    'app/(shell)/orders/layout.tsx': layout('(shell)/orders'),
    'app/(shell)/orders/page.tsx':
      "import { List } from '../../../src/list.tsx';\nconst t = await getTranslations('sellers');\nt('title');",
    'src/list.tsx': `'use client';\n${list}`,
    ...more,
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
  return dir;
}
const inList = (body) => `export function List({ row, t: tGiven }) {\n${body}\n}`;
const problemsOf = (...args) => checkPanelMessages(panel(...args)).problems;

describe('panel messages check', () => {
  it('passes when each folder sends what its client components read, server texts aside', () => {
    expect(problemsOf(inList("const t = useTranslations('orders'); return t('title');"))).toEqual(
      [],
    );
  });

  it.each([
    ['a text of a section', "const t = useTranslations('orders'); t(`status.${row.status}`);"],
    ['a text named whole', "const t = useTranslations(); t('orders.status.new');"],
    ['a constant elsewhere', 'const t = useTranslations(); t(row.key ?? KEYS.late);'],
    ['a key only the data knows', "const t = useTranslations('orders'); t(row.key);"],
    ['a translator handed on', "const t = useTranslations('orders'); return label(t, row);"],
  ])('finds %s that is not sent', (_, body) => {
    const list = `const KEYS = { late: 'orders.status.late' };\n${inList(body)}`;
    expect(problemsOf(list).join()).toContain('"(shell)/orders" does not send: orders.');
  });

  it('follows the files a client component imports, and names the one that reads the text', () => {
    const more = {
      'src/badge.tsx':
        "export function Badge() { return useTranslations('orders.status')('new'); }",
    };
    const [problem] = problemsOf(
      "import { Badge } from './badge.tsx';\nconst t = useTranslations('orders'); t('title');",
      undefined,
      more,
    );
    expect(problem).toContain('src/badge.tsx ((shell)/orders/page.tsx)');
  });

  it('keeps two translators of one name in one file apart', () => {
    const list =
      "export function List() { const t = useTranslations('orders'); return t('title'); }\n" +
      "export function Other() { const t = useTranslations('sellers'); return t('address.line1'); }";
    const problems = problemsOf(list);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/does not send: sellers\.address\.line1$/);
  });

  it.each([
    ['a section from a variable', 'const t = useTranslations(row.section); t("title");'],
    ['a key asked for with has', 'const t = useTranslations(); t.has(row.labelKey);'],
    ['a helper reading an unknown section', 'return tGiven(`${row.section}.title`);'],
    ['the hook handed on', 'const runtime = {\nuseTranslations,\n};'],
  ])('asks for a comment on %s, and reads it', (_, body) => {
    const used = "const o = useTranslations('orders'); o('title');\n";
    expect(problemsOf(inList(used + body)).join()).toContain('reads texts the check cannot name');
    const said = body.replace(/^(?=.*(row\.|useTranslations,))/m, '// messages: sellers.address\n');
    const problems = problemsOf(inList(used + said));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/does not send: sellers\.address\.line1$/);
  });

  it('refuses a listed text that is gone, sent twice or not used, and a missing layout', () => {
    const problems = problemsOf(inList("const t = useTranslations('orders'); t('title');"), {
      '(shell)/orders': ['nav', 'orders.gone', 'orders.title', 'sellers'],
      '(shell)/x': [],
    });
    expect(problems.map((problem) => problem.replace(/^"\(shell\)\/orders" lists /, ''))).toEqual([
      'app/(shell)/x/layout.tsx has to use <RouteTexts folder="(shell)/x">',
      '"nav", which a folder around it sends already',
      '"orders.gone", which is not in en.json',
      '"sellers", which no page of it uses any more',
    ]);
  });

  it('refuses a client component that reads the whole catalogue', () => {
    expect(
      problemsOf(inList("const t = useTranslations('orders'); t('title'); useMessages();")).join(),
    ).toContain('src/list.tsx reads the whole catalogue');
  });

  it('writes the smallest lists, and leaves right ones as they are', () => {
    const list = inList(
      "const t = useTranslations('orders'); t('title'); t(`status.${row.status}`);",
    );
    const update = (table) =>
      checkPanelMessages(panel(list, table), { write: true }).table['(shell)/orders'];
    expect(update({ '(shell)/orders': [] })).toEqual(['orders.status', 'orders.title']);
    expect(update({ '(shell)/orders': ['orders', 'sellers'] })).toEqual(['orders']);
  });
});
