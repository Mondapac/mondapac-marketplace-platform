import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { STOREFRONT_PAGE_READ } from '../contracts/permissions';
import { countPageRows, exportPageRows, listPageRows, pageRowRef } from './page-list-flow';
import type { PageRecord } from './ports/page.repository';
import type { StorefrontDependencies } from './storefront-dependencies';
import { ListStorefrontPageRows } from './use-cases/list-page-rows.use-case';

// The Pages super list over an in-memory page store: views and their counts, the search, the
// type, template, draft and last-change filters, the sorts (a never-changed system page sorts
// last by date), paging, the export (rows, chosen ids, a formula title) and the closed query.
// The navigation is never a row. Both Market fixtures.

const NOW = Temporal.Instant.from('2026-12-22T10:00:00Z');
const id = (n: number): Id<'StorefrontPage'> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<'StorefrontPage'>;
};
const ACCOUNT = parseId('01990000-0000-7000-8000-0000000000ad');
const SESSION = parseId('01990000-0000-7000-8000-000000000061');
if (!ACCOUNT.ok || !SESSION.ok) throw new Error('bad id');

function dynamic(
  n: number,
  title: string,
  slug: string,
  change: Partial<PageRecord> = {},
): PageRecord {
  return {
    id: id(n),
    kind: 'dynamic',
    systemKey: null,
    slug,
    templateKey: 'campaign-landing',
    title,
    seo: {},
    linked: null,
    startsAt: null,
    endsAt: null,
    archivedAt: null,
    archivedRedirect: null,
    createdAt: Temporal.Instant.from('2026-12-01T00:00:00Z'),
    updatedAt: Temporal.Instant.from(`2026-12-${String(n).padStart(2, '0')}T00:00:00Z`),
    ...change,
  };
}

describe.each([['AU'], ['ZZ']] as const)('the Pages super list in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ACCOUNT.value as Id<'Account'>,
      sessionId: SESSION.value as Id<'Session'>,
      sellerId: null,
    }),
    'page-list-abcd',
  );
  const buyer = testCallContext(market, 'anonymous');

  /** What the store holds: a home page the admin changed, and four landing pages. */
  function depsFor(rows: readonly PageRecord[], published: readonly number[], drafts: number[]) {
    return {
      clock: new FixedClock(NOW),
      unitOfWork: new FakeUnitOfWork(),
      pages: {
        listPages: () => Promise.resolve(rows),
        summaries: () =>
          Promise.resolve(
            rows.map((row, index) => ({
              pageId: row.id,
              draftVersionNo: drafts.includes(index) ? 2 : null,
              publishedVersionNo: published.includes(index) ? 1 : null,
              publishedAt: published.includes(index)
                ? Temporal.Instant.from('2026-12-10T00:00:00Z')
                : null,
            })),
          ),
      },
    } as unknown as StorefrontDependencies;
  }

  const ROWS: PageRecord[] = [
    {
      ...dynamic(1, 'Home page', 'unused'),
      kind: 'system',
      systemKey: 'home',
      slug: null,
      templateKey: 'system.home',
    },
    dynamic(2, 'Ramadan specials', 'ramadan-specials'),
    dynamic(3, '=HYPERLINK("x")', 'formula', { templateKey: 'info-page' }),
    dynamic(4, 'Eid gifts', 'eid-gifts', { endsAt: Temporal.Instant.from('2026-12-05T00:00:00Z') }),
    dynamic(5, 'Old sale', 'old-sale', {
      archivedAt: Temporal.Instant.from('2026-12-06T00:00:00Z'),
    }),
  ];
  // Home and Ramadan and Eid are published, Eid has ended, the formula page is a draft with a draft.
  const deps = depsFor(ROWS, [0, 1, 3, 4], [1, 2]);
  const list = (query: object) => listPageRows(deps, admin, { query });
  const titles = async (query: object): Promise<string[]> => {
    const answer = await list(query);
    if (!answer.ok) throw new Error(JSON.stringify(answer.error));
    return answer.value.items.map((row) => row.title);
  };

  it('lists every system page that is a row, and never the navigation', async () => {
    const answer = await list({ pageSize: '100' });
    if (!answer.ok) throw new Error('refused');
    const keys = answer.value.items.map((row) => row.systemKey);
    expect(keys).toContain('home');
    expect(keys).toContain('help');
    expect(keys).not.toContain('navigation');
    expect(answer.value.total).toBe(answer.value.items.length);
  });

  it('counts each view under the same filters, status by status', async () => {
    const counts = await countPageRows(deps, admin, { query: { kind: 'dynamic' } });
    expect(counts).toMatchObject({
      ok: true,
      value: { all: 4, published: 1, ended: 1, archived: 1, draft: 1, scheduled: 0, default: 0 },
    });
    const system = await countPageRows(deps, admin, { query: { kind: 'system' } });
    if (!system.ok) throw new Error('refused');
    expect(system.value.published).toBe(1);
    expect(system.value.default).toBe(system.value.all - 1);
  });

  it('filters by view, search, type, template and draft', async () => {
    expect(await titles({ view: 'ended', kind: 'dynamic' })).toEqual(['Eid gifts']);
    expect(await titles({ q: 'RAMADAN' })).toEqual(['Ramadan specials']);
    expect(await titles({ q: '/l/eid' })).toEqual(['Eid gifts']);
    expect(await titles({ template: 'info-page' })).toEqual(['=HYPERLINK("x")']);
    expect(
      await titles({ kind: 'dynamic', draft: 'yes', sort: 'title', direction: 'asc' }),
    ).toEqual(['=HYPERLINK("x")', 'Ramadan specials']);
    expect(await titles({ kind: 'dynamic', draft: 'no', sort: 'title' })).toHaveLength(2);
  });

  it('filters by the last change, leaving out a page that was never changed', async () => {
    const from = '2026-12-04T00:00:00Z';
    const to = '2026-12-05T00:00:00Z';
    expect(
      await titles({ updatedFrom: from, updatedTo: to, sort: 'title', direction: 'asc' }),
    ).toEqual(['Eid gifts']);
    const open = await titles({ updatedFrom: '2026-12-01T00:00:00Z', pageSize: '100' });
    expect(open).not.toContain('help');
    expect(open).toHaveLength(5);
  });

  it('sorts, with a page that was never changed after every dated one', async () => {
    const asc = await titles({ kind: 'dynamic', sort: 'updated', direction: 'asc' });
    expect(asc).toEqual(['Ramadan specials', '=HYPERLINK("x")', 'Eid gifts', 'Old sale']);
    const all = await titles({ sort: 'updated', direction: 'desc', pageSize: '100' });
    expect(all[0]).toBe('Old sale');
    expect(all.at(-1)).not.toBe('Home page');
    expect(
      await titles({ kind: 'dynamic', sort: 'status', direction: 'asc', pageSize: '100' }),
    ).toEqual(['=HYPERLINK("x")', 'Ramadan specials', 'Eid gifts', 'Old sale']);
  });

  it('pages with numbers or with Previous and next', async () => {
    const second = await list({ kind: 'dynamic', page: '2', pageSize: '3', sort: 'title' });
    expect(second).toMatchObject({
      ok: true,
      value: { page: 2, pageSize: 3, total: 4, hasNext: false, paging: 'pages' },
    });
    const prevNext = await list({ kind: 'dynamic', pageSize: '3', paging: 'prev-next' });
    expect(prevNext).toMatchObject({ ok: true, value: { total: null, hasNext: true } });
  });

  it('refuses an unknown key, a wrong value and a repeated key', async () => {
    expect(await list({ nope: 'x' })).toMatchObject({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'nope', code: 'unknown-field' }] },
    });
    expect(await list({ view: 'live' })).toMatchObject({
      ok: false,
      error: { fields: [{ path: 'view', code: 'value' }] },
    });
    expect(await list({ template: 'system.nothing' })).toMatchObject({ ok: false });
    expect(await list({ draft: 'maybe' })).toMatchObject({ ok: false });
    expect(await list({ kind: ['system', 'dynamic'] })).toMatchObject({
      ok: false,
      error: { fields: [{ path: 'kind', code: 'type' }] },
    });
    expect(await list({ updatedFrom: 'yesterday' })).toMatchObject({ ok: false });
    expect(await list({ sort: 'nope' })).toMatchObject({ ok: false });
  });

  it('refuses everyone who is not an admin, through the gate too', async () => {
    expect(await list({})).toMatchObject({ ok: true });
    expect(await listPageRows(deps, buyer, { query: {} })).toMatchObject({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(await countPageRows(deps, buyer, { query: {} })).toMatchObject({ ok: false });
    expect(ListStorefrontPageRows.access.rule).toEqual({
      kind: 'permissions',
      allOf: [STOREFRONT_PAGE_READ.key],
    });
  });

  describe('the export', () => {
    const exporting = { ...deps, sheetWriter: undefined as never };
    const text = async (query: object): Promise<string> => {
      const answer = await exportPageRows(exporting, admin, { query });
      if (!answer.ok) throw new Error(`refused: ${JSON.stringify(answer.error)}`);
      let out = '';
      for await (const chunk of answer.value.chunks) {
        out += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
      }
      return out;
    };

    it('writes what the list shows, with the chosen columns, and guards a formula title', async () => {
      const all = await text({ kind: 'dynamic', columns: 'template,draft', sort: 'title' });
      expect(all).toContain('Page,Title,Address,Type,Status,Template,Has draft');
      expect(all).toContain("'=HYPERLINK");
      expect(all).toContain('/l/ramadan-specials');
      expect(all).toContain('Landing page');
      expect(all.split('\n').filter((line) => line !== '')).toHaveLength(5);
      expect(await text({ view: 'ended', kind: 'dynamic' })).not.toContain('Ramadan');
    });

    it('writes the chosen pages by id or by system key, and refuses one that is not a row', async () => {
      const picked = await text({ ids: `${id(2)},home` });
      expect(picked).toContain('Ramadan specials');
      expect(picked).toContain('Home page');
      expect(picked).not.toContain('Eid gifts');
      expect(pageRowRef(ROWS[0] as never)).toBeDefined();
      for (const ids of [id(99), 'navigation', 'a,a', `${id(2)},${id(2)}`]) {
        expect(await exportPageRows(exporting, admin, { query: { ids } })).toMatchObject({
          ok: false,
        });
      }
      expect(await exportPageRows(exporting, admin, { query: { ids: id(99) } })).toMatchObject({
        ok: false,
        error: { code: 'storefront.page-not-found' },
      });
      expect(await exportPageRows(exporting, buyer, { query: {} })).toMatchObject({ ok: false });
    });
  });
});
