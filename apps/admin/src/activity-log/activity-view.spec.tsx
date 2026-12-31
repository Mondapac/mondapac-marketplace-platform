// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Toaster } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { downloadMembers } from '../memberships/members/members-export.ts';
import type { StepUpProof } from '../step-up/step-up.tsx';
import { exportBody } from './activity-export.tsx';
import { ActivityView } from './activity-view.tsx';
import { recordHref, type ActivityEntry, type ActivityRow, type EntryField } from './types.ts';

const call = vi.mocked(callApi);
const id = (n: number) => `01990000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const [SARA, SHOP, FIRST, SECOND] = [id(1), id(2), id(11), id(12)];

const row = (over: Partial<ActivityRow> = {}): ActivityRow => ({
  id: FIRST,
  occurredAt: '2026-12-31T03:42:07Z',
  actor: { kind: 'staff', id: SARA, name: 'Sara Ahmadi' },
  actingAs: false,
  action: 'sellers.minimum-order.changed',
  module: 'sellers',
  area: 'sellers',
  kind: 'change',
  target: { type: 'sellers.seller', id: SHOP, name: 'Green Valley Foods' },
  request: 'request-0001',
  fields: ['status'],
  ...over,
});
const field = (name: string, kind: string, before: unknown, after: unknown): EntryField => ({
  name,
  kind,
  changed: true,
  before: before === undefined ? { state: 'absent' } : { state: 'value', value: before },
  after: after === undefined ? { state: 'absent' } : { state: 'value', value: after },
});
const entryOf = (over: Partial<ActivityEntry> = {}): ActivityEntry => ({
  ...row(),
  fields: [],
  twoStep: false,
  seal: { epoch: 1, number: 48213, sealedAt: '2026-12-31T03:47:00Z' },
  sameRequest: 1,
  currency: 'AUD',
  ...over,
});
const failure = (status: number) => ({ ok: false, failure: { status, code: 'x' } });

let page: object;
let entry: unknown;

beforeEach(() => {
  window.matchMedia = (() => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  window.history.replaceState(null, '', '/security/activity');
  page = {
    items: [
      row(),
      row({
        id: SECOND,
        actor: { kind: 'account', id: id(3), name: null },
        target: { type: 'ordering.order', id: id(4), name: null },
        fields: ['a', 'b', 'c', 'd', 'e'],
      }),
    ],
    total: 2,
    totalCapped: false,
    page: 1,
    pageSize: 25,
    paging: 'pages',
    hasNext: false,
  };
  entry = { ok: true, status: 200, body: entryOf() };
  call.mockReset();
  call.mockImplementation(((_method: string, path: string) => {
    const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, body });
    if (path.startsWith('lists/')) return ok({ items: [], canShare: true });
    if (path === 'security/admin/audit-log/filters')
      return ok({
        modules: ['sellers'],
        areas: ['money', 'sellers'],
        actions: [{ action: 'sellers.minimum-order.changed' }],
        targetTypes: ['sellers.seller'],
      });
    if (path.startsWith('security/admin/audit-log?')) return ok(page);
    if (path.startsWith('security/admin/audit-log/')) return Promise.resolve(entry);
    return Promise.reject(new Error(path));
  }) as never);
});
afterEach(cleanup);

const open = (search = '', permissionKeys: readonly string[] = ['security.audit-log.view']) => {
  window.history.replaceState(null, '', `/security/activity${search === '' ? '' : `?${search}`}`);
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <ActivityView
        search={search}
        permissionKeys={permissionKeys}
        people={[{ id: SARA, name: 'Sara Ahmadi' }]}
        canPickSellers={false}
        zone="Australia/Brisbane"
        paging="pages"
        accountId="a"
        marketId="AU"
        csrfToken="t"
      />
    </NextIntlClientProvider>,
  );
};
const listed = () =>
  call.mock.calls
    .map(([, path]) => path)
    .filter((path) => path.startsWith('security/admin/audit-log?'))
    .map((path) => new URLSearchParams(path.split('?')[1]));
const params = () => new URLSearchParams(window.location.search);
const plain = (text: string | null) => (text ?? '').replace(/[\u00a0\u202f]/g, ' ');

describe('the Activity export', () => {
  const EXPORT = 'security/admin/audit-log/export';
  const keys = ['security.audit-log.view', 'security.audit-log.export'];
  const sent = vi.fn<(path: string, init: RequestInit) => Promise<Response>>();
  const bodyOf = (call = 0) =>
    JSON.parse(sent.mock.calls[call]![1].body as string) as Record<string, unknown>;
  const answer = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  const file = () =>
    new Response('\uFEFFWhen (UTC),After\r\n2026,"a: 1\nb: 2"\r\n2026,\r\n', {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="activity-2026-12-31.csv"',
      },
    });

  beforeEach(() => {
    sent.mockReset();
    sent.mockImplementation(() => Promise.resolve(file()));
    vi.stubGlobal('fetch', sent);
    URL.createObjectURL = () => 'blob:x';
    URL.revokeObjectURL = () => undefined;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const openExport = async (search = '', permissionKeys = keys) => {
    open(search, permissionKeys);
    render(<Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />);
    await screen.findByText('Sara Ahmadi');
  };
  const choose = async () => {
    fireEvent.click(screen.getByRole('button', { name: /Bulk action/ }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Export/ }));
    return screen.findByRole('dialog');
  };

  it('sends the ticked records and the columns on show, and says how many came', async () => {
    await openExport();
    fireEvent.click(screen.getAllByRole('checkbox', { name: /^Select Changed a seller/ })[0]!);
    const dialog = await choose();
    expect(within(dialog).getByText('Export 1 record')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    expect(await screen.findByText('Exported 2 records.')).toBeTruthy();
    expect(sent.mock.calls[0]![0]).toBe(`/api/${EXPORT}`);
    expect(bodyOf()).toEqual({
      format: 'csv',
      columns: 'changed,area',
      ids: [FIRST],
      direction: 'desc',
    });
  });

  it('sends the filters and the order of the list for all that match', async () => {
    page = { ...page, total: 10_000, totalCapped: true, hasNext: true };
    await openExport(`view=money&seller=${SHOP}`);
    fireEvent.click(screen.getAllByRole('checkbox', { name: /Select all/ })[0]!);
    fireEvent.click(await screen.findByRole('button', { name: /Select all matching/ }));
    fireEvent.click(screen.getByRole('button', { name: /Bulk action/ }));
    expect(screen.getByText('All matching records selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Bulk action/ }));
    const dialog = await choose();
    // More than the list counts: no number that is not true.
    expect(within(dialog).getByText('Export all matching records')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('radio', { name: /XLSX/ }));
    sent.mockResolvedValue(answer(413, { code: 'batch.too-large', details: { max: 10_000 } }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    expect(await screen.findByText(/one file holds up to 10,000\./)).toBeTruthy();
    const { from, to, ...body } = bodyOf();
    expect(body).toEqual({
      format: 'xlsx',
      columns: 'changed,area',
      view: 'money',
      seller: SHOP,
      direction: 'desc',
    });
    expect(Date.parse(to as string) - Date.parse(from as string)).toBe(30 * 86_400_000);
  });

  it('asks for the two-step code, then sends the same request again', async () => {
    const actionKey = 'security.audit-log.export';
    sent.mockResolvedValueOnce(
      answer(403, { code: 'second-factor.required', details: { actionKey } }),
    );
    const prove = vi.fn<StepUpProof>(() => Promise.resolve('verified'));
    const body = exportBody(
      { kind: 'ids', ids: [FIRST], direction: 'asc' },
      [],
      'csv',
      'UTC',
      'pages',
    );
    await expect(
      downloadMembers(body, 't', prove, { path: EXPORT, fileName: 'activity' }),
    ).resolves.toBe(2);
    expect(prove.mock.calls[0]![0]).toMatchObject({ details: { actionKey } });
    expect(bodyOf(0)).toEqual({ format: 'csv', ids: [FIRST], direction: 'asc' });
    expect(bodyOf(1)).toEqual(bodyOf(0));
  });

  it('sends the search and two days of its own, on the clock of the zone', () => {
    const query = {
      tab: 'all',
      q: 'refund',
      filters: { when: '2026-12-01..2026-12-02' },
      sort: 'occurred',
      direction: 'asc',
      page: 3,
    } as const;
    const all = { kind: 'all', query, total: 1 } as const;
    const { from, to, ...body } = exportBody(
      all,
      ['request'],
      'csv',
      'Australia/Brisbane',
      'pages',
    );
    expect(body).toEqual({ format: 'csv', columns: 'request', q: 'refund', direction: 'asc' });
    expect(Date.parse(from as string)).toBe(Date.parse('2026-11-30T14:00:00Z'));
    expect(Date.parse(to as string)).toBe(Date.parse('2026-12-02T14:00:00Z'));
    // Previous and next: the route's own order applies.
    expect(exportBody(all, [], 'csv', 'UTC', 'prev-next')).not.toHaveProperty('direction');
  });

  it('offers no export without its permission', async () => {
    await openExport('', ['security.audit-log.view']);
    expect(screen.queryByRole('button', { name: /Bulk action/ })).toBeNull();
  });
});

describe('the Activity list', () => {
  it('opens with the last 30 days, newest first, and shows names and field names only', async () => {
    open();
    const table = await screen.findByRole('table', { name: 'Activity' });
    expect(await within(table).findByText('Sara Ahmadi')).toBeTruthy();
    expect(within(table).getByText('Green Valley Foods')).toBeTruthy();
    // A buyer or a person of a seller's team is never named.
    expect(within(table).getByText('Not named')).toBeTruthy();
    expect(within(table).getByText(/2 more/)).toBeTruthy();
    const asked = listed()[0]!;
    expect(asked.get('sort')).toBe('occurred');
    expect(asked.get('direction')).toBe('desc');
    const days = (Date.parse(asked.get('to')!) - Date.parse(asked.get('from')!)) / 86_400_000;
    expect(days).toBe(30);
    expect(asked.has('when')).toBe(false);
    expect(screen.getByRole('button', { name: /Remove filter When is Last 30 days/ })).toBeTruthy();
    // Export is the only bulk action and comes with its own route: no menu without an entry.
    expect(screen.queryByRole('button', { name: 'Bulk action' })).toBeNull();
  });

  it('searches all time once the chip is off, and keeps view and filters in the URL', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: /Remove filter When/ }));
    await waitFor(() => expect(listed().at(-1)!.has('from')).toBe(false));
    expect(params().get('when')).toBe('all');
    fireEvent.click(screen.getByRole('button', { name: 'Money' }));
    await waitFor(() => expect(listed().at(-1)!.get('view')).toBe('money'));
    expect(params().get('view')).toBe('money');
  });

  it('keeps the search text out of the URL', async () => {
    open();
    fireEvent.change(await screen.findByRole('searchbox'), { target: { value: 'MP-7K3D-9QXA' } });
    await waitFor(() => expect(listed().at(-1)!.get('q')).toBe('MP-7K3D-9QXA'));
    expect(window.location.href).not.toContain('MP-7K3D');
  });

  it('says that more records match than the API counted', async () => {
    page = { ...page, total: 10_000, totalCapped: true, hasNext: true };
    open();
    expect(await screen.findByText('1–2 of more than 10,000')).toBeTruthy();
    fireEvent.click(
      await screen.findByRole('checkbox', { name: 'Select all records on this page' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Select all matching, more than 10,000' }));
    expect(screen.getByText('All matching records are selected, more than 10,000')).toBeTruthy();
  });

  it('names a person of the filter, and asks for them', async () => {
    open(`actor=${SARA}&view=people`);
    expect(await screen.findByRole('button', { name: /Person is Sara Ahmadi/ })).toBeTruthy();
    expect(listed()[0]!.get('actor')).toBe(SARA);
    expect(listed()[0]!.get('view')).toBe('people');
  });
});

describe('the filter panel', () => {
  const panelWith = async (field: string) => {
    fireEvent.click(await screen.findByRole('button', { name: /^Filter/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Add condition' }));
    const fields = screen.getAllByRole<HTMLSelectElement>('combobox', { name: 'Field' });
    const last = fields.at(-1)!;
    const names = [...last.options].map((option) => option.text);
    const choose = (name: string) =>
      fireEvent.change(last, {
        target: { value: [...last.options].find((option) => option.text === name)!.value },
      });
    if (names.includes(field)) choose(field);
    return { names, choose };
  };

  it('empties the box when the field changes, and refuses the short ID of the list', async () => {
    open();
    await screen.findByText('Sara Ahmadi');
    const { choose } = await panelWith('Record ID');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'request-0001' } });
    choose('Request ID');
    const box = screen.getByRole<HTMLInputElement>('textbox');
    expect(box.value).toBe('');
    choose('Record ID');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '0000000a' } });
    expect(screen.getByText(/This is not a whole ID/)).toBeTruthy();
  });

  it('leaves out what it has no choices for, and keeps a chosen one', async () => {
    const answers = call.getMockImplementation()!;
    call.mockImplementation(((method: string, path: string) =>
      path === 'security/admin/audit-log/filters'
        ? Promise.resolve(failure(500))
        : answers(method as never, path)) as never);
    open('action=sellers.minimum-order.changed');
    await screen.findByText('Sara Ahmadi');
    const { names } = await panelWith('Action');
    expect(names).not.toContain('Area');
    expect(names).not.toContain('Record type');
    expect(names).not.toContain('Module');
    expect(screen.getAllByText("Changed a seller's minimum order").length).toBeGreaterThan(2);
  });
});

describe('the page of a record', () => {
  it.each([
    ['sellers.seller', 'sellers.seller.view', '/sellers/'],
    ['ordering.order', 'ordering.order.view', '/orders/'],
    ['catalog.product', 'catalog.platform-product.edit', '/catalog/products/'],
    ['commission-payouts.payout', 'commission-payouts.payout.view', '/payouts/'],
    ['identity.role', 'identity.platform-role.view', '/settings/roles/'],
    ['marketing.campaign', 'marketing.campaign.view', '/campaigns/'],
    ['promotions.promotion', 'promotions.promotion.manage', '/promotions/'],
    ['security.alert', 'security.centre.view', '/security/alerts/'],
  ])('of %s asks for the key of that page, %s', (type, key, start) => {
    expect(recordHref({ type, id: SHOP }, [key])?.startsWith(`${start}${SHOP}`)).toBe(true);
    expect(recordHref({ type, id: SHOP }, ['security.audit-log.view'])).toBeNull();
  });
});

describe('one record', () => {
  const openFirst = async () => {
    open();
    const rows = await screen.findAllByRole('button', { name: "Changed a seller's minimum order" });
    fireEvent.click(rows[0]!);
    return screen.findByRole('dialog');
  };

  it('opens beside the list with its own URL, and Back closes it', async () => {
    const panel = await openFirst();
    expect(await within(panel).findByText('No. 48,213 in the chain')).toBeTruthy();
    expect(within(panel).getByText('sellers.minimum-order.changed')).toBeTruthy();
    expect(within(panel).queryByText(/two-step/)).toBeNull();
    expect(params().get('entry')).toBe(FIRST);
    const asked = listed().length;
    window.history.back();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(params().has('entry')).toBe(false);
    // The list stayed as it was: it is not read again.
    expect(listed()).toHaveLength(asked);
  });

  it('opens from a link whatever the list shows, and Close stays on the page', async () => {
    open(`entry=${id(99)}`);
    const panel = await screen.findByRole('dialog');
    expect(call.mock.calls.some(([, path]) => path.endsWith(`/${id(99)}`))).toBe(true);
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.pathname + window.location.search).toBe('/security/activity');
  });

  it('goes back once, also after a double click on Close', async () => {
    const panel = await openFirst();
    const back = vi.spyOn(window.history, 'back');
    const close = within(panel).getByRole('button', { name: 'Close' });
    fireEvent.click(close);
    fireEvent.click(close);
    expect(back).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    back.mockRestore();
    expect(window.location.search).toBe('');
    // The next record opens and closes as the first one did.
    fireEvent.click(
      screen.getAllByRole('button', { name: "Changed a seller's minimum order" })[0]!,
    );
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Close' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it.each([
    [404, /This record was not found/],
    [403, 'You don’t have access to this record.'],
    [429, /You opened many records/],
  ])('answers %i in the drawer, beside the list', async (status, text) => {
    entry = failure(status);
    const panel = await openFirst();
    expect(await within(panel).findByText(text)).toBeTruthy();
  });

  it('tries again after a failure', async () => {
    entry = failure(500);
    const panel = await openFirst();
    const retry = await within(panel).findByRole('button', { name: 'Try again' });
    entry = { ok: true, status: 200, body: entryOf({ seal: null, twoStep: true }) };
    fireEvent.click(retry);
    expect(await within(panel).findByText('Waiting to be sealed')).toBeTruthy();
    expect(within(panel).getByText('Staff, with two-step code')).toBeTruthy();
  });

  it('shows the other records of the request in the list, over all time', async () => {
    entry = { ok: true, status: 200, body: entryOf({ sameRequest: 3 }) };
    const panel = await openFirst();
    expect(
      await within(panel).findByText('2 other actions were written by this request.'),
    ).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Show them' }));
    await waitFor(() => expect(listed().at(-1)!.get('request')).toBe('request-0001'));
    expect(listed().at(-1)!.has('from')).toBe(false);
    expect(window.location.search).toBe('?request=request-0001');
    expect(screen.queryByRole('dialog')).toBeNull();
    // The row that opened the drawer is gone: the focus goes to the new list, not to the page's top.
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Activity' }));
    // Back: the record again, over the same view and filters (a search is not in the address).
    window.history.back();
    await waitFor(() => expect(params().get('entry')).toBe(FIRST));
    await waitFor(() => expect(listed().at(-1)!.has('from')).toBe(true));
  });

  it('links to the page of the record only for who may open it', async () => {
    let panel = await openFirst();
    await within(panel).findByText('Technical details');
    expect(within(panel).queryByRole('link')).toBeNull();
    cleanup();
    open(`entry=${FIRST}`, ['security.audit-log.view', 'sellers.seller.view']);
    panel = await screen.findByRole('dialog');
    expect((await within(panel).findByRole('link')).getAttribute('href')).toBe(`/sellers/${SHOP}`);
  });
});

describe('the values of a record', () => {
  const cells = async (over: Partial<ActivityEntry>, name: string) => {
    entry = { ok: true, status: 200, body: entryOf(over) };
    open(`entry=${FIRST}`);
    const panel = await screen.findByRole('dialog');
    const line = (await within(panel).findByRole('rowheader', { name })).closest('tr')!;
    return within(line)
      .getAllByRole('cell')
      .map((cell) => plain(cell.textContent));
  };

  // A store credit limit is a bare number: `setting` says if it counts money or days, and the
  // Market says which money. The row records the setting on one side only.
  it.each([
    ['AUD', 'balance-cap', ['$50.00', '$75.00']],
    ['JPY', 'balance-cap', [/5,000/, /7,500/]],
    ['AUD', 'request-expiry-days', ['5,000 days', '7,500 days']],
  ])('writes a limit in %s with the setting %s', async (currency, setting, expected) => {
    const shown = await cells(
      {
        currency,
        fields: [
          field('setting', 'enumOf(balance-cap|request-expiry-days)', undefined, setting),
          field('amount', 'integer', 5000, 7500),
        ],
      },
      'Amount',
    );
    expected.forEach((text, side) =>
      typeof text === 'string' ? expect(shown[side]).toBe(text) : expect(shown[side]).toMatch(text),
    );
    expect(shown[0]).not.toBe(shown[1]);
  });

  it('gives each side the kind that stood beside it then', async () => {
    const shown = await cells(
      {
        fields: [
          field('marginKind', 'enumOf(percent|fixed)', 'percent', 'fixed'),
          field('marginValue', 'integer', 1000, 1000),
        ],
      },
      'Margin value',
    );
    expect(shown).toEqual(['10.00%', '$10.00']);
  });

  it('keeps a value that was not recorded, one never shown and one withheld apart', async () => {
    const fields: EntryField[] = [
      { ...field('status', 'code', undefined, 'x'), after: { state: 'withheld' } },
      { ...field('sessionId', 'id', 'x', 'x'), before: { state: 'hidden' } },
    ];
    expect(await cells({ fields }, 'Status')).toEqual([
      'Not recorded',
      'Your role can’t see this value',
    ]);
    cleanup();
    expect((await cells({ fields }, 'Session ID'))[0]).toBe('Never shown');
  });

  it('says that a reason was given, never the reason', async () => {
    entry = {
      ok: true,
      status: 200,
      body: entryOf({ fields: [field('reasonGiven', 'boolean', undefined, true)] }),
    };
    open(`entry=${FIRST}`);
    expect(
      await screen.findByText(
        'Kept on the page of the seller, order or other item, not in this log.',
      ),
    ).toBeTruthy();
  });
});
