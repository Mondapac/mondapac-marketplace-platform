import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { ExportFile } from '../../../platform/list-export';
import { MEMBERSHIPS_MEMBER_EXPORT_STEP_UP } from '../contracts/step-up';
import { MEMBERSHIPS_LISTS } from './member-list-definition';
import { MembersHarness, T0, testId } from '../../../../test/support/members-harness';
import { ExportMembers } from './use-cases/export-members.use-case';
import { GrantMember } from './use-cases/grant-member.use-case';
import { ListMembers } from './use-cases/list-members.use-case';
import { PauseMember } from './use-cases/pause-member.use-case';

// The Members super list and its export (build PR 1.2): tabs, search, filters, sorting, paging, the
// row actions, the saved filters and the file.

async function textOf({ chunks }: ExportFile): Promise<string> {
  const parts: Uint8Array[] = [];
  for await (const chunk of chunks) parts.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(parts).toString('utf8');
}

describe.each([['AU'], ['ZZ']] as const)('the Members list in market %s', (code) => {
  let h: MembersHarness;
  let ids: Record<'plain' | 'spender' | 'given' | 'paused', string>;

  /** Four buyers: on Bronze, on Silver by orders, on Gold given for a week, and paused. */
  beforeEach(async () => {
    h = new MembersHarness(code);
    await h.open();
    const plain = await h.member(1, 'Ana');
    h.ledger.buy(T0.subtract({ hours: 1 }), 250 * h.unit);
    const spender = await h.member(2, 'Sara M.');
    h.clock.advance(Temporal.Duration.from({ hours: 1 }));
    const given = await h.member(3, '=Sum(A1)');
    await new GrantMember(h.gate, h.deps).execute(h.admin(), {
      memberId: given,
      planId: h.planId('gold'),
      until: '2026-12-31',
      reason: 'Goodwill',
    });
    const paused = await h.member(4, null);
    await new PauseMember(h.gate, h.deps).execute(h.admin(), {
      memberId: paused,
      programId: h.programId(),
      paused: true,
      reason: 'Abuse',
    });
    ids = { plain, spender, given, paused };
  });

  const list = async (input: object = {}) => {
    const page = await new ListMembers(h.gate, h.deps).execute(h.admin(), input);
    if (!page.ok) throw new Error(JSON.stringify(page.error));
    return page.value;
  };
  const idsOf = async (input: object) => (await list(input)).items.map((row) => row.memberId);
  const refused = (input: object) => new ListMembers(h.gate, h.deps).execute(h.admin(), input);
  const file = (input: object = {}) => new ExportMembers(h.gate, h.deps).execute(h.admin(), input);

  it('shows who is on which plan, how, since when and with what spend', async () => {
    const page = await list({ q: 'Sara' });
    expect(page).toMatchObject({
      total: 1,
      searchCapped: false,
      buyerNamesHidden: false,
      currency: h.currency,
      items: [
        {
          rowId: `${h.programId()}:${ids.spender}`,
          name: 'Sara M.',
          audience: 'buyer',
          plan: { key: 'silver', name: 'Silver' },
          source: 'orders',
          pause: null,
          activity: { days: 90, spendMinor: BigInt(250 * h.unit), orders: 1 },
          actions: ['view', 'grant', 'pause'],
        },
      ],
    });
  });

  it('counts the tabs and the members of each plan by source', async () => {
    const page = await list({ view: 'paused' });
    expect(page.counts).toEqual({
      all: 4,
      buyers: 4,
      sellers: 0,
      given: 1,
      'ending-soon': 1,
      paused: 1,
    });
    expect(page.items).toMatchObject([
      { memberId: ids.paused, plan: null, pause: { reason: 'Abuse' }, actions: ['view', 'resume'] },
    ]);
    const club = page.programs.find((program) => program.id === h.programId())!;
    expect(club.plans.map(({ name, grantable }) => [name, grantable])).toEqual([
      ['Bronze', false],
      ['Silver', true],
      ['Gold', true],
    ]);
    expect(club.plans[2]!.members).toEqual([{ source: 'admin', count: 1 }]);
  });

  it('narrows by tab, filters and a search, together', async () => {
    const minor = String(250 * h.unit);
    expect(await idsOf({ view: 'given' })).toEqual([ids.given]);
    expect(await idsOf({ view: 'ending-soon' })).toEqual([ids.given]);
    expect(await idsOf({ view: 'sellers' })).toEqual([]);
    expect(await idsOf({ view: 'given', source: 'orders' })).toEqual([]);
    expect(await idsOf({ source: 'none' })).toEqual([ids.paused]);
    expect(await idsOf({ planId: h.planId('silver') })).toContain(ids.spender);
    expect(await idsOf({ programId: testId(9) })).toEqual([]);
    expect(await idsOf({ minSpend: minor, maxSpend: minor, q: 'Ana' })).toEqual([]);
    expect(await idsOf({ minOrders: '1', q: ids.spender })).toEqual([ids.spender]);
    expect(
      await idsOf({ untilFrom: '2026-12-25T00:00:00Z', untilTo: '2027-01-05T00:00:00Z' }),
    ).toEqual([ids.given]);
  });

  it('sorts with the ones without a value last, and pages both ways', async () => {
    const sorted = await idsOf({ sort: 'since', direction: 'asc' });
    expect(sorted.at(-1)).toBe(ids.paused);
    expect(sorted.slice(0, 2)).toEqual([ids.plain, ids.spender]);
    expect((await idsOf({ sort: 'since', direction: 'desc' })).at(-1)).toBe(ids.paused);
    const first = await list({ pageSize: 3, page: 1 });
    expect(first).toMatchObject({ total: 4, hasNext: true });
    const second = await list({ pageSize: 3, page: 2, paging: 'prev-next' });
    expect(second).toMatchObject({ total: null, hasNext: false });
    expect(new Set([...first.items, ...second.items].map((row) => row.rowId)).size).toBe(4);
  });

  it.each([
    [{ view: 'x' }, 'view'],
    [{ q: 'a' }, 'q'],
    [{ source: 'x' }, 'source'],
    [{ planId: 'x' }, 'planId'],
    [{ minSpend: '-1' }, 'minSpend'],
    [{ minSpend: '2', maxSpend: '1' }, 'maxSpend'],
    [{ sort: 'name' }, 'sort'],
    [{ pageSize: 101 }, 'pageSize'],
    [{ page: 40_001, pageSize: 25 }, 'page'],
  ])('refuses %j', async (input, path) => {
    expect(await refused(input)).toMatchObject(
      err({ code: 'validation.failed', fields: [{ path }] }),
    );
  });

  it('refuses a search nobody can answer instead of a wrong list, and keeps names it may not show', async () => {
    h.directory = 'unavailable';
    expect(await refused({ q: 'Sara' })).toEqual(err({ code: 'memberships.unavailable' }));
    expect((await list()).items).toHaveLength(4);
    h.directory = 'denied';
    const page = await list();
    expect(page.buyerNamesHidden).toBe(true);
    expect(page.items.every((row) => row.name === null && row.email === null)).toBe(true);
    expect(await idsOf({ q: 'Sara' })).toEqual([]);
  });

  it('offers only what the admin holds, and shows no member of another Market', async () => {
    h.held.clear();
    expect((await list()).items.every((row) => row.actions.join() === 'view')).toBe(true);
    const other = new MembersHarness(code === 'AU' ? 'ZZ' : 'AU');
    const page = await new ListMembers(h.gate, h.deps).execute(other.admin(), {});
    expect(page).toMatchObject(ok({ items: [], total: 0 }));
  });

  it('exports what the filter matches, for a code, and audits the count only', async () => {
    const answer = await file({ q: 'Sum(', columns: 'spend,email,source' });
    if (!answer.ok) throw new Error(answer.error.code);
    expect(answer.value.filename).toMatch(/^members-2026-12-24\.csv$/);
    const lines = (await textOf(answer.value)).replace('\uFEFF', '').trim().split(/\r?\n/);
    expect(lines[0]).toBe('Member,Type,Level,Spend,Currency,Spend days,Email,Source');
    // A name that is a formula is written as text.
    expect(lines[1]).toMatch(/^'=Sum\(A1\),Buyer,Gold,/);
    expect(lines[1]).toMatch(/,buyer3@x\.test,Given by an admin$/);
    expect(lines).toHaveLength(2);
    expect(h.codes.at(-1)).toBe(MEMBERSHIPS_MEMBER_EXPORT_STEP_UP);
    expect(h.audit.at(-1)).toMatchObject({
      action: 'memberships.members.exported',
      after: { format: 'csv', rowCount: 1, selection: 'filter' },
    });
    expect(JSON.stringify(h.audit.at(-1))).not.toContain('Sum');
  });

  it('exports the chosen rows in their order, and nothing without a code', async () => {
    const rowIds = [ids.spender, ids.plain, testId(9)].map((id) => `${h.programId()}:${id}`);
    const answer = await file({ rowIds, columns: '' });
    if (!answer.ok) throw new Error(answer.error.code);
    const lines = (await textOf(answer.value)).trim().split(/\r?\n/);
    expect(lines.slice(1).map((line) => line.split(',')[0])).toEqual(['Sara M.', 'Ana']);
    const xlsx = await file({ rowIds, format: 'xlsx' });
    expect(xlsx.ok && xlsx.value.filename).toMatch(/\.xlsx$/);
    expect(await file({ rowIds: ['x'] })).toMatchObject(err({ fields: [{ path: 'rowIds' }] }));
    const many = Array.from({ length: 201 }, () => rowIds[0]);
    expect(await file({ rowIds: many })).toEqual(err({ code: 'batch.too-large', max: 200 }));
    const audited = h.audit.length;
    h.hasCode = false;
    expect(await file()).toMatchObject(err({ code: 'second-factor.required' }));
    expect(h.audit).toHaveLength(audited);
  });

  it('refuses an export without its names before the code is spent, and breaks off a later one', async () => {
    const [spent, audited] = [h.codes.length, h.audit.length];
    h.directory = 'unavailable';
    expect(await file({})).toEqual(err({ code: 'memberships.unavailable' }));
    const rowIds = [`${h.programId()}:${ids.plain}`];
    expect(await file({ rowIds })).toEqual(err({ code: 'memberships.unavailable' }));
    expect([h.codes.length, h.audit.length]).toEqual([spent, audited]);
    h.directory = 'open';
    const answer = await file({});
    h.directory = 'unavailable';
    if (!answer.ok) throw new Error(answer.error.code);
    await expect(textOf(answer.value)).rejects.toThrow('names unavailable');
  });

  it('saves a filter the list accepts, and none with a search in it', () => {
    const [definition] = MEMBERSHIPS_LISTS;
    const parse = (payload: object) =>
      definition!.parsePayload({
        v: 1,
        view: 'given',
        sort: 'spend',
        direction: 'desc',
        ...payload,
      });
    expect(parse({ filters: { minSpend: '100', source: 'admin' } })).toEqual(
      ok({
        v: 1,
        view: 'given',
        filters: { minSpend: '100', source: 'admin' },
        sort: 'spend',
        direction: 'desc',
      }),
    );
    expect(parse({ filters: { minSpend: 'x' } })).toMatchObject(
      err({ fields: [{ path: 'payload.filters.minSpend' }] }),
    );
    expect(parse({ q: 'Sara' })).toMatchObject(err({ fields: [{ path: 'payload.q' }] }));
  });
});
