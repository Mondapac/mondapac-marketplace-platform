// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import { STEP_UP_CANCELLED } from '../step-up/step-up.tsx';
import { expectToast } from '../../test/toast-spy.ts';
import { OwnAmountsList } from './own-amounts-list.tsx';
import type { OwnAmountKind, OwnAmountRow, OwnAmountSettings } from './types.ts';

const call = vi.mocked(callApi);
const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const refused = (status: number, code: string) => ({
  ok: false as const,
  failure: { status, code },
});

const AREAS = 'promotions/admin/free-delivery/areas';
const SELLERS = 'promotions/admin/free-delivery/sellers';
const settings = (over: Partial<OwnAmountSettings> = {}): OwnAmountSettings => ({
  enabled: true,
  mode: 'WHOLE_CART',
  waitingFor: null,
  currency: 'AUD',
  defaultMinor: '9900',
  version: 7,
  ...over,
});
const row = (id: string, over: Partial<OwnAmountRow> = {}): OwnAmountRow => ({
  id,
  name: id.toUpperCase(),
  region: 'QLD',
  delivers: true,
  known: true,
  ownMinor: null,
  amountMinor: '9900',
  ...over,
});
const LOGAN = row('logan', { name: 'Logan', ownMinor: '6000', amountMinor: '6000' });
const IPSWICH = row('ipswich', { name: 'Ipswich', delivers: false });
const GONE = row('lgoan', {
  name: null,
  region: null,
  delivers: null,
  known: false,
  ownMinor: '100',
  amountMinor: '100',
});

const bulks = () =>
  call.mock.calls.filter(([method, path]) => method === 'POST' && path.endsWith('/bulk'));
const lists = (kind = AREAS) =>
  call.mock.calls.filter(([method, path]) => method === 'GET' && path.startsWith(`${kind}?`));

type Bulk = (body: { dryRun?: boolean; ids?: readonly string[] }) => ApiResult<unknown>;
function serve(
  rows: readonly OwnAmountRow[],
  over: Partial<OwnAmountSettings>,
  bulk: Bulk,
  total: number | null,
) {
  call.mockImplementation((method, path, body) => {
    if (method === 'POST') return Promise.resolve(bulk(body as object));
    if (path.includes('/counts')) {
      return Promise.resolve(ok({ all: 40, own: 1, default: 39, unknown: 1 }));
    }
    if (path.includes('/free-delivery/')) {
      return Promise.resolve(
        ok({
          items: path.includes('view=unknown') ? [GONE] : rows,
          total,
          page: 1,
          pageSize: 25,
          paging: total === null ? 'prev-next' : 'pages',
          hasNext: total === null || total > rows.length,
          settings: settings(over),
          regions: ['NSW', 'QLD'],
        }),
      );
    }
    return Promise.resolve(ok({ items: [] }));
  });
}
const counted: Bulk = ({ dryRun, ids }) =>
  ok({
    matched: ids?.length ?? 40,
    changed: 1,
    version: dryRun === true ? 7 : 8,
    ...(dryRun === true && ids === undefined ? { rowsKey: 'these-rows' } : {}),
  });

async function mount({
  kind = 'areas',
  rows = [LOGAN, IPSWICH],
  over = {},
  bulk = counted,
  total = 40,
}: {
  kind?: OwnAmountKind;
  rows?: readonly OwnAmountRow[];
  over?: Partial<OwnAmountSettings>;
  bulk?: Bulk;
  total?: number | null;
} = {}) {
  serve(rows, over, bulk, total);
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <OwnAmountsList
        kind={kind}
        initial={{ settings: settings(over), regions: ['NSW', 'QLD'] }}
        canOpenRules
        csrfToken="csrf"
        paging={total === null ? 'prev-next' : 'pages'}
        accountId="account"
        marketId="AU"
      />
    </NextIntlClientProvider>,
  );
  await screen.findByRole('checkbox', { name: `Select ${rows[0]?.name}` });
}
const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const inDialog = async (name: string) => within(await screen.findByRole('dialog', { name }));

beforeEach(() => {
  vi.resetAllMocks();
  window.localStorage.clear();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('Free delivery by area', () => {
  it('shows each area with the amount that applies, the tabs with counts and the default', async () => {
    await mount();
    const logan = screen.getByText('Logan').closest('tr');
    expect(logan?.textContent).toContain('$60.00');
    expect(logan?.textContent).toContain('Own amount');
    expect(logan?.textContent).toContain('Yes');
    const ipswich = screen.getByText('Ipswich').closest('tr');
    expect(ipswich?.textContent).toContain('$99.00');
    expect(ipswich?.textContent).toContain('Default');
    expect(ipswich?.textContent).toContain('No');
    expect(await screen.findByText('Unknown area (1)')).toBeTruthy();
    expect(screen.getByText(/without their own amount use the default, \$99\.00/)).toBeTruthy();
    // Export needs no selection, and there is no Bulk action menu.
    expect(button('Export…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Bulk action' })).toBeNull();
  });

  it.each([
    [{ enabled: false }, 'Free delivery from this setting is off.', false],
    [{ waitingFor: 'tax-ruling' }, 'Buyers do not get free delivery yet', false],
    [{ mode: 'PER_SELLER' }, 'Amounts by area are not used now', true],
  ] as const)('says what buyers get now: %o', async (over, text, unused) => {
    await mount({ over });
    expect(screen.getByText(text)).toBeTruthy();
    const other = screen.queryByRole('link', { name: 'Open amounts by seller' });
    expect(other?.getAttribute('href') ?? null).toBe(
      unused ? '/settings/free-delivery/sellers' : null,
    );
  });

  it('sets one amount for the ticked areas with one code for the version seen', async () => {
    await mount();
    tick('Select Logan');
    tick('Select Ipswich');
    fireEvent.click(button('Set amount'));
    const dialog = await inDialog('Set the amount for 2 areas');
    const field = dialog.getByLabelText<HTMLInputElement>('Free delivery from');
    fireEvent.change(field, { target: { value: '0' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Set amount' }));
    expect(dialog.getByText(/Enter an amount above zero/)).toBeTruthy();
    expect(bulks()).toHaveLength(1); // the count
    fireEvent.change(field, { target: { value: '79.50' } });
    const before = lists().length;
    fireEvent.click(dialog.getByRole('button', { name: 'Set amount' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(bulks()[1]?.[2]).toEqual({
      action: 'set',
      thresholdMinor: '7950',
      expectedVersion: 7,
      ids: ['logan', 'ipswich'],
    });
    await expectToast('Amount changed for 1 area');
    await waitFor(() => expect(lists().length).toBeGreaterThan(before));
    // Nothing stays ticked after a change, and the focus is on the list.
    expect(screen.queryByText('2 areas selected')).toBeNull();
    await waitFor(() => expect(document.activeElement?.querySelector('table')).toBeTruthy());
  });

  it.each([40, null])(
    'takes everything that matches back to the default, counted by the server (total: %s)',
    async (total) => {
      await mount({ total });
      tick('Select all areas on this page');
      fireEvent.click(button(total === null ? 'Select all matching' : 'Select all 40 matching'));
      fireEvent.click(button('Use default'));
      const dialog = await inDialog('Use the default for 40 areas?');
      expect(dialog.getByText(/1 of 40 selected areas has its own amount/)).toBeTruthy();
      expect(bulks()[0]?.[2]).toMatchObject({ action: 'default', dryRun: true });
      fireEvent.click(dialog.getByRole('button', { name: 'Use default' }));
      await waitFor(() => expect(bulks()).toHaveLength(2));
      expect(bulks()[1]?.[2]).toEqual({
        action: 'default',
        expectedVersion: 7,
        matching: { view: 'all' },
        expectedRows: 'these-rows',
      });
    },
  );

  it('offers only Remove for amounts of unknown areas', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: /^Unknown area/ }));
    expect(await screen.findByText('Not in Service areas')).toBeTruthy();
    tick('Select lgoan');
    expect(screen.queryByRole('button', { name: 'Set amount' })).toBeNull();
    fireEvent.click(button('Remove'));
    const dialog = await inDialog('Remove the amount of 1 unknown area?');
    fireEvent.click(dialog.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(bulks()).toHaveLength(2));
    expect(bulks()[1]?.[2]).toEqual({ action: 'remove', expectedVersion: 7, ids: ['lgoan'] });
    await expectToast('Amount removed for 1 unknown area');
  });

  it('keeps the dialog and the ticked rows when the code dialog is closed', async () => {
    await mount({
      bulk: (body) => (body.dryRun === true ? counted(body) : refused(0, STEP_UP_CANCELLED)),
    });
    tick('Select Logan');
    fireEvent.click(button('Set amount'));
    const dialog = await inDialog('Set the amount for 1 area');
    fireEvent.change(dialog.getByLabelText('Free delivery from'), { target: { value: '50' } });
    dialog.getByRole('button', { name: 'Set amount' }).focus();
    fireEvent.click(dialog.getByRole('button', { name: 'Set amount' }));
    await waitFor(() => expect(bulks()).toHaveLength(2));
    await waitFor(() =>
      expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Cancel' }).disabled).toBe(
        false,
      ),
    );
    expect(dialog.getByLabelText<HTMLInputElement>('Free delivery from').value).toBe('50');
    // The focus is back on what was pressed, not lost behind the dialog.
    await waitFor(() =>
      expect(document.activeElement).toBe(dialog.getByRole('button', { name: 'Set amount' })),
    );
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('1 area selected')).toBeTruthy();
  });

  it('changes nothing and reads the list again after somebody else changed it', async () => {
    await mount({
      bulk: (body) =>
        body.dryRun === true ? counted(body) : refused(409, 'promotions.free-delivery-changed'),
    });
    tick('Select Logan');
    fireEvent.click(button('Use default'));
    const dialog = await inDialog('Use the default for 1 area?');
    const before = lists().length;
    fireEvent.click(dialog.getByRole('button', { name: 'Use default' }));
    const notice = await screen.findByText('Nothing was changed');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement?.contains(notice)).toBe(true);
    await waitFor(() => expect(lists().length).toBeGreaterThan(before));
  });

  it('says when a change is for too many rows, and cannot be confirmed', async () => {
    await mount({ bulk: () => refused(413, 'batch.too-large') });
    tick('Select Logan');
    fireEvent.click(button('Set amount'));
    expect(await screen.findByText(/at most 1,000 rows/)).toBeTruthy();
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole<HTMLButtonElement>('button', { name: 'Set amount' }).disabled).toBe(
      true,
    );
  });

  it('goes back to the amount after the server failed, with what was typed', async () => {
    await mount({ bulk: (body) => (body.dryRun === true ? counted(body) : refused(500, 'x')) });
    tick('Select Logan');
    fireEvent.click(button('Set amount'));
    const dialog = await inDialog('Set the amount for 1 area');
    const field = dialog.getByLabelText<HTMLInputElement>('Free delivery from');
    fireEvent.change(field, { target: { value: '50' } });
    field.focus();
    fireEvent.submit(field.closest('form')!);
    expect(await dialog.findByRole('alert')).toBeTruthy();
    expect(field.value).toBe('50');
    expect(document.activeElement).toBe(field);
  });

  it('says when the rows could not be counted, and counts them again', async () => {
    let answers = 0;
    await mount({
      bulk: (body) => ((answers += 1) === 1 ? refused(500, 'internal') : counted(body)),
    });
    tick('Select Logan');
    fireEvent.click(button('Set amount'));
    expect(await screen.findByText(/selected rows can't be counted right now/)).toBeTruthy();
    const dialog = within(screen.getByRole('dialog'));
    const confirm = () => dialog.getByRole<HTMLButtonElement>('button', { name: 'Set amount' });
    expect(confirm().disabled).toBe(true);
    fireEvent.click(dialog.getByRole('button', { name: 'Try again' }));
    expect(document.activeElement).toBe(dialog.getByLabelText('Free delivery from'));
    await inDialog('Set the amount for 1 area');
    expect(confirm().disabled).toBe(false);
    expect(screen.queryByText(/can't be counted/)).toBeNull();
  });

  it('keeps rows ticked over pages, but not over a change somebody else made', async () => {
    await mount();
    tick('Select Logan');
    fireEvent.click(button('Page 2'));
    await waitFor(() => expect(lists().at(-1)?.[1]).toContain('page=2'));
    expect(screen.getByText('1 area selected')).toBeTruthy();
    serve([LOGAN, IPSWICH], { version: 8 }, counted, 40);
    fireEvent.click(button('Page 1'));
    expect(await screen.findByText('Your selection was cleared')).toBeTruthy();
    expect(screen.queryByText('1 area selected')).toBeNull();
    expect(screen.queryByText('Nothing was changed')).toBeNull();
  });

  it('exports the ticked rows with the columns on show', async () => {
    const file = vi.fn().mockResolvedValue({ ok: false, json: () => Promise.resolve(null) });
    vi.stubGlobal('fetch', file);
    await mount();
    tick('Select Logan');
    fireEvent.click(button('Export…'));
    const dialog = await inDialog('Export areas');
    fireEvent.click(dialog.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(file).toHaveBeenCalled());
    const url = new URL(String(file.mock.calls[0]?.[0]), 'http://panel');
    expect(url.pathname).toBe(`/api/${AREAS}/export`);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      view: 'all',
      ids: 'logan',
      columns: 'region,delivers,amount,source',
    });
    vi.unstubAllGlobals();
  });

  it.each([
    [/^Own amount/, 'No area has its own amount. All use the default.'],
    [/^Default/, 'Every area has its own amount.'],
  ])('says why the tab %s is empty', async (tab, text) => {
    await mount();
    serve([], {}, counted, 0);
    fireEvent.click(button(tab));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByText(/Areas come from/)).toBeNull();
  });

  it('does not drop an amount filter that cannot be read, nor a range that ends first', async () => {
    await mount();
    fireEvent.click(button(/^Filter/));
    fireEvent.change(screen.getByLabelText('Field'), { target: { value: 'amountTo' } });
    const typed = screen.getByRole('textbox', { name: 'Value' });
    fireEvent.change(typed, { target: { value: 'abc' } });
    const before = lists().length;
    fireEvent.click(button('Apply'));
    expect(screen.getByText(/Enter an amount above zero/)).toBeTruthy();
    expect(document.activeElement).toBe(typed);
    fireEvent.change(typed, { target: { value: '80' } });
    fireEvent.click(button('Add condition'));
    fireEvent.change(screen.getAllByLabelText('Field')[1]!, { target: { value: 'amountFrom' } });
    fireEvent.change(screen.getAllByRole('textbox', { name: 'Value' })[1]!, {
      target: { value: '90' },
    });
    fireEvent.click(button('Apply'));
    expect(screen.getByText(/is above "Amount up to"/)).toBeTruthy();
    expect(lists()).toHaveLength(before);
  });

  it('filters by an amount typed in the Market currency, with a chip', async () => {
    await mount();
    fireEvent.click(button(/^Filter/));
    fireEvent.change(screen.getByLabelText('Field'), { target: { value: 'amountTo' } });
    const typed = screen.getByRole('textbox', { name: 'Value' });
    fireEvent.change(typed, { target: { value: '80' } });
    fireEvent.click(button('Apply'));
    expect(await screen.findByText('Amount up to $80.00')).toBeTruthy();
    await waitFor(() => expect(lists().at(-1)?.[1]).toContain('amountTo=8000'));
  });

  it('shows a retry when the list cannot be read', async () => {
    await mount();
    cleanup();
    call.mockResolvedValue(refused(503, 'promotions.unavailable'));
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <OwnAmountsList
          kind="areas"
          initial={{ settings: settings(), regions: [] }}
          canOpenRules={false}
          csrfToken="csrf"
          paging="pages"
          accountId="account"
          marketId="AU"
        />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByText(/Areas can't be loaded right now/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Change the default' })).toBeNull();
  });
});

describe('Free delivery by seller', () => {
  const id = '0190a000-0000-7000-8000-00000000000a';
  it('is the same list without states, for another currency too', async () => {
    const shop = row(id, {
      name: 'Honey Shop',
      region: null,
      delivers: null,
      ownMinor: '3000',
      amountMinor: '3000',
    });
    const unnamed = row('0190b000-0000-7000-8000-00000000000b', {
      name: null,
      region: null,
      delivers: null,
    });
    await mount({
      kind: 'sellers',
      rows: [shop, unnamed],
      over: { currency: 'JPY', mode: 'PER_SELLER' },
    });
    expect(screen.queryByText('State')).toBeNull();
    expect(screen.getByText('Store 0000000B')).toBeTruthy();
    expect(screen.getByText('Honey Shop').closest('tr')?.textContent).toMatch(/3,000/);
    expect(screen.queryByText('Amounts by seller are not used now')).toBeNull();
    fireEvent.click(button('Actions for Honey Shop'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Set amount' }));
    const dialog = await inDialog('Set the amount for Honey Shop');
    fireEvent.change(dialog.getByLabelText('Free delivery from'), { target: { value: '4000' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Set amount' }));
    await waitFor(() => expect(bulks()).toHaveLength(1));
    expect(bulks()[0]?.slice(1, 3)).toEqual([
      `${SELLERS}/bulk`,
      { action: 'set', thresholdMinor: '4000', expectedVersion: 7, ids: [id] },
    ]);
  });
});
