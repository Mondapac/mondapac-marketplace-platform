// @vitest-environment jsdom
import { Toaster, toast } from '@mondapac/ui';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en.json';

// One router for the whole page, as Next gives it: a new one each render would read the lists again.
const { push, router } = vi.hoisted(() => {
  const push = vi.fn();
  return { push, router: { replace: vi.fn(), push, refresh: vi.fn() } };
});
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/delivery-costs',
  useSearchParams: () => new URLSearchParams('tab=invoices'),
}));
vi.mock('../../../api/client.ts', () => ({ callApi: vi.fn() }));
// The step-up provider is not on the page here: the guarded call goes as it is.
vi.mock('../../../step-up/step-up.tsx', async () => {
  const { callApi } = await import('../../../api/client.ts');
  return { useGuardedCall: () => callApi, isStepUpCancelled: () => false };
});

import { callApi, type ApiResult } from '../../../api/client.ts';
import type { AdminOrderPage, AdminOrderRow } from '../../../orders/types.ts';
import { AddInvoice } from './add-invoice.tsx';
import { InvoiceCheck } from './invoice-check.tsx';
import {
  DETAIL,
  FILE,
  INVOICES,
  KINDS,
  LINES,
  invoiceList,
  line,
  lineList,
} from './invoice.fixture.ts';
import { InvoicesTab } from './invoices-tab.tsx';
import type { InvoiceDetail } from './invoice-types.ts';

/** The orders list as the API names it: its rows are `orders`, not `items`. */
type OrdersAnswer = Record<keyof Pick<AdminOrderPage, 'orders'>, readonly Partial<AdminOrderRow>[]>;

const call = vi.mocked(callApi);
const ok = <T,>(body: T): ApiResult<T> => ({ ok: true, status: 200, body });
const refused = (code: string, status = 409, details?: object): ApiResult<never> => ({
  ok: false,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
const LIST = 'shipping/admin/courier-invoices';
const ONE = `${LIST}/${DETAIL.id}`;

type Answer = (method: string, path: string, body: unknown) => ApiResult<unknown> | undefined;
let detail: InvoiceDetail;
let lines = LINES;
function serve(answer: Answer = () => undefined) {
  call.mockImplementation((method: string, path: string, body?: unknown) => {
    const given = answer(method, path, body);
    if (given !== undefined) return Promise.resolve(given as ApiResult<never>);
    const [route] = path.split('?');
    if (route === 'lists/admin/saved-filters')
      return Promise.resolve(ok({ items: [], canShare: true }) as never);
    if (route === LIST && method === 'GET') return Promise.resolve(ok(invoiceList()) as never);
    if (route === ONE) return Promise.resolve(ok(detail) as never);
    if (route === `${ONE}/lines`) return Promise.resolve(ok(lineList(lines)) as never);
    return Promise.resolve(refused('network', 0));
  });
}
const asked = (method: string, start: string) =>
  call.mock.calls.filter(([m, path]) => m === method && path.startsWith(start));

const show = (body: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      {body}
      <Toaster labels={{ region: 'Action notifications', close: 'Close' }} />
    </NextIntlClientProvider>,
  );
const rowOf = async (text: string) => (await screen.findByText(text)).closest('tr')!;

beforeEach(() => {
  detail = DETAIL;
  lines = LINES;
  serve();
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  toast.dismiss();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const tab = (canManage = true) =>
  show(
    <InvoicesTab
      paging="pages"
      accountId="acc-1"
      marketId="AU"
      csrfToken="csrf-1"
      zone="Australia/Brisbane"
      canManage={canManage}
    />,
  );
const check = (props: Partial<Parameters<typeof InvoiceCheck>[0]> = {}) =>
  show(
    <InvoiceCheck
      initial={detail}
      paging="pages"
      accountId="acc-1"
      marketId="AU"
      csrfToken="csrf-1"
      zone="Australia/Brisbane"
      canManage
      canOpenOrders
      {...props}
    />,
  );

describe('the Invoices tab', () => {
  it('lists the invoices with their days, difference and state, and links each to its page', async () => {
    tab();
    const first = within(await rowOf('UD-2026-1183'));
    expect(first.getByRole('link', { name: 'UD-2026-1183' }).getAttribute('href')).toBe(
      `/delivery-costs/invoices/${INVOICES[0]!.id}`,
    );
    for (const text of ['Uber Direct', '1 Dec to 23 Dec', '$1,926.20', '+$60.20', '10 to decide'])
      expect(first.getByText(text)).toBeTruthy();
    expect(within(await rowOf('AP-55120')).getByText('Total does not match')).toBeTruthy();
    expect(within(await rowOf('Z2U-77810')).getByText('Ready to confirm')).toBeTruthy();
    expect(within(await rowOf('UD-2026-1121')).getByText('\u2212$3.10')).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Not finished (3)' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Add invoice' }).getAttribute('href')).toBe(
      '/delivery-costs/invoices/new',
    );
  });

  it('reads the list once, not on every render, and hides Add without the manage key', async () => {
    tab(false);
    await rowOf('UD-2026-1183');
    await screen.findByRole('button', { name: 'Not finished (3)' });
    // The page, and the one-row read of the tab counts.
    expect(asked('GET', LIST)).toHaveLength(2);
    expect(screen.queryByRole('link', { name: 'Add invoice' })).toBeNull();
  });

  it('exports the ticked invoices with both days of the deliveries', async () => {
    const files: string[] = [];
    vi.stubGlobal('fetch', (path: string) => {
      files.push(path);
      return Promise.resolve(new Response('x'));
    });
    URL.createObjectURL = () => 'blob:x';
    URL.revokeObjectURL = () => undefined;
    tab();
    await rowOf('UD-2026-1183');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select DRV-0412' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Export…' }));
    expect(await screen.findByText('The file holds the selected invoice.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(files).toHaveLength(1));
    const query = new URL(files[0]!, 'http://x').searchParams;
    expect(query.get('ids')).toBe(INVOICES[1]!.id);
    expect(query.get('columns')).toBe('deliveries-from,deliveries-to');
    expect(query.get('sort')).toBe('issued');
  });
});

describe('the check page', () => {
  it('shows the figures of the invoice and holds Confirm until no line is left', async () => {
    check();
    expect(screen.getByRole('heading', { level: 1, name: 'UD-2026-1183' })).toBeTruthy();
    for (const text of [
      'Matches the file',
      '148 deliveries',
      'Not confirmed yet',
      '2 decided · 141 lines matched',
      '4 deliveries',
    ])
      expect(screen.getByText(text)).toBeTruthy();
    const confirm = screen.getByRole('button', { name: 'Confirm' });
    expect(confirm).toHaveProperty('disabled', true);
    expect(document.getElementById(confirm.getAttribute('aria-describedby')!)?.textContent).toBe(
      '10 lines left',
    );
    expect(await screen.findByRole('button', { name: 'Problems (12)' })).toBeTruthy();
    // Problems is the first tab, so the API's own default.
    expect(asked('GET', `${ONE}/lines?`)[0]![1]).not.toContain('view=');
  });

  it('words each line, and never shows an unknown estimate as nothing', async () => {
    check();
    const extra = within(await rowOf('MP-7K3D-9QX2-1'));
    expect(extra.getByText('Extra charge: return')).toBeTruthy();
    expect(extra.getByText('+$5.80')).toBeTruthy();
    const unknown = within(await rowOf('MP-7K3D-9QX6-1'));
    expect(unknown.getAllByText('Not known')).toHaveLength(2);
    // Not found: the courier's own reference stands in, and it can only be disputed.
    const missing = within(await rowOf('del_4Tz9k5'));
    expect(missing.getByText('Disputed')).toBeTruthy();
    expect(missing.getByRole('button', { name: 'Undo: del_4Tz9k5' })).toBeTruthy();
    const billed = within(await rowOf('MP-7K3D-9QX4-1'));
    expect(billed.queryByRole('button', { name: /^Accept/ })).toBeNull();
    expect(billed.getByRole('button', { name: /^Dispute/ })).toBeTruthy();
  });

  it('accepts a line at once and reads the header and the lines again', async () => {
    serve((method, path) =>
      method === 'POST' && path === `${ONE}/lines/decisions`
        ? ok({ undecidedCount: 9, changedCount: 1, skipped: [] })
        : undefined,
    );
    check();
    await rowOf('MP-7K3D-9QX1-1');
    detail = { ...DETAIL, undecidedCount: 9 };
    fireEvent.click(screen.getByRole('button', { name: 'Accept: MP-7K3D-9QX1-1' }));
    expect(await screen.findByText('1 line updated')).toBeTruthy();
    expect(await screen.findByText('9 lines left')).toBeTruthy();
    expect(asked('POST', ONE)[0]!.slice(1)).toEqual([
      `${ONE}/lines/decisions`,
      { action: 'accept', ids: [LINES[0]!.id] },
      'csrf-1',
    ]);
  });

  it('runs a bulk action on every matching line by filter, and tells what was left alone', async () => {
    serve((method, path) => {
      if (method === 'POST')
        return ok({
          undecidedCount: 3,
          changedCount: 7,
          skipped: [
            { code: 'not-acceptable', count: 3 },
            { code: 'new-code', count: 1 },
          ],
        });
      return path.startsWith(`${ONE}/lines?`) ? ok({ ...lineList(), total: 40 }) : undefined;
    });
    check();
    await rowOf('MP-7K3D-9QX1-1');
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Select all lines on this page' })[0]!);
    fireEvent.click(await screen.findByRole('button', { name: 'Select all 40 matching' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Accept' }));
    // Everything that matches: asked first.
    const ask = await screen.findByRole('dialog', { name: 'Accept 40 lines?' });
    expect(asked('POST', ONE)).toHaveLength(0);
    fireEvent.click(within(ask).getByRole('button', { name: 'Accept' }));
    const left = await screen.findByRole('dialog', { name: '4 lines were left as they are' });
    expect(within(left).getByText(/3 lines can only be disputed/)).toBeTruthy();
    expect(within(left).getByText('1 line could not be changed.')).toBeTruthy();
    expect(asked('POST', ONE)[0]![2]).toEqual({ action: 'accept', filter: { view: 'problems' } });
  });

  it('names another type for an already billed line', async () => {
    serve((method) =>
      method === 'POST' ? ok({ undecidedCount: 10, changedCount: 1, skipped: [] }) : undefined,
    );
    check();
    await rowOf('MP-7K3D-9QX4-1');
    fireEvent.click(screen.getByRole('button', { name: 'Actions for MP-7K3D-9QX4-1' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Change type of charge…' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.queryByRole('option', { name: 'Delivery' })).toBeNull();
    fireEvent.change(dialog.getByLabelText('Type of charge'), { target: { value: 'waiting' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(asked('POST', ONE)[0]![2]).toEqual({
        action: 'set-kind',
        kind: 'waiting',
        ids: [LINES[3]!.id],
      }),
    );
  });

  it('opens the order of a line by its reference', async () => {
    serve((_, path) =>
      path.startsWith('ordering/admin/orders?')
        ? ok({ orders: [{ orderId: 'o-1' }] } satisfies OrdersAnswer)
        : undefined,
    );
    check();
    await rowOf('MP-7K3D-9QX1-1');
    fireEvent.click(screen.getByRole('button', { name: 'Actions for MP-7K3D-9QX1-1' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Open order' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/orders/o-1'));
    expect(asked('GET', 'ordering/')[0]![1]).toBe(
      'ordering/admin/orders?q=MP-7K3D-9QX1-1&page=1&pageSize=1',
    );
  });

  it('confirms with the version on show, and names the rows another invoice counts', async () => {
    detail = { ...DETAIL, undecidedCount: 0 };
    let taken = true;
    serve((method) =>
      method !== 'POST'
        ? undefined
        : taken
          ? refused('shipping.courier-invoice-charge-taken', 409, {
              rows: [{ rowNumber: 7, code: 'charge-taken' }],
              rowCount: 3,
            })
          : ok({}),
    );
    check();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/1 disputed line stays open/)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm' }));
    expect(await dialog.findByText(/in file rows 7 and 2 more\./)).toBeTruthy();
    taken = false;
    detail = { ...detail, status: 'confirmed', confirmedAt: '2026-12-24T01:00:00Z' };
    fireEvent.click(dialog.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText('Invoice UD-2026-1183 confirmed')).toBeTruthy();
    expect(await screen.findByText(/disputed line waits/)).toBeTruthy();
    expect(asked('POST', ONE)[0]!.slice(1, 3)).toEqual([`${ONE}/confirm`, { version: 3 }]);
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
  });

  it('settles a dispute after Confirm only once asked', async () => {
    detail = { ...DETAIL, status: 'confirmed', undecidedCount: 0 };
    lines = [line(1, 'price-different', { decision: 'disputed' })];
    serve((method) =>
      method === 'POST' ? ok({ undecidedCount: 0, changedCount: 1, skipped: [] }) : undefined,
    );
    check();
    await rowOf('MP-7K3D-9QX1-1');
    fireEvent.click(screen.getByRole('button', { name: 'Close: MP-7K3D-9QX1-1' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Close 1 disputed line?' }));
    expect(asked('POST', ONE)).toHaveLength(0);
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    await waitFor(() =>
      expect(asked('POST', ONE)[0]![2]).toEqual({ action: 'close', ids: [lines[0]!.id] }),
    );
  });

  it('never offers Confirm for a total that does not match, and voids with a reason', async () => {
    detail = { ...DETAIL, undecidedCount: 0, fileTotalMinor: '192000' };
    serve((method) => (method === 'POST' ? ok({}) : undefined));
    check();
    expect(screen.getByText(/add up to \$1,920\.00/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Confirm' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: 'Void' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('button', { name: 'Void' })).toHaveProperty('disabled', true);
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: ' Wrong file ' } });
    detail = {
      ...detail,
      status: 'voided',
      voidedAt: '2026-12-24T01:00:00Z',
      voidReason: 'Wrong file',
    };
    fireEvent.click(dialog.getByRole('button', { name: 'Void' }));
    expect(await screen.findByText('Voided on 24 Dec 2026')).toBeTruthy();
    expect(screen.getByText('Wrong file')).toBeTruthy();
    expect(asked('POST', ONE)[0]!.slice(1, 3)).toEqual([
      `${ONE}/void`,
      { version: 3, reason: 'Wrong file' },
    ]);
    expect(screen.queryByRole('button', { name: 'Void' })).toBeNull();
  });

  it('says that the GST is not known, and takes the total from the paper with a reason', async () => {
    serve((method) => (method === 'POST' ? ok({}) : undefined));
    check();
    const factOf = (label: string) => screen.getByText(label).nextElementSibling?.textContent;
    expect(factOf('GST in the total')).toBe('Not known');
    expect(screen.getByText('The GST of this invoice is not known')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Enter GST' }));
    const dialog = within(
      await screen.findByRole('dialog', { name: 'GST of invoice UD-2026-1183' }),
    );
    const save = () => fireEvent.click(dialog.getByRole('button', { name: 'Save GST' }));
    save();
    expect(dialog.getByText('Type the GST as an amount, such as 175.11.')).toBeTruthy();
    expect(dialog.getByText('Write a reason.')).toBeTruthy();
    const amount = dialog.getByLabelText('GST total (AUD)');
    expect(document.activeElement).toBe(amount);
    fireEvent.change(amount, { target: { value: '1926.20' } });
    expect(dialog.getByText(/must be between \$0\.00 and \$1,926\.20/)).toBeTruthy();
    fireEvent.change(amount, { target: { value: '175.11' } });
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: ' On the paper ' } });
    expect(asked('POST', ONE)).toHaveLength(0);
    detail = {
      ...DETAIL,
      gst: {
        ...DETAIL.gst,
        entered: { minor: '17511', at: '2026-12-24T01:00:00Z', reason: 'On the paper' },
      },
    };
    save();
    expect(await screen.findByText('GST of invoice UD-2026-1183 saved')).toBeTruthy();
    expect(asked('POST', ONE)[0]!.slice(1, 5)).toEqual([
      `${ONE}/gst`,
      { version: 3, gstMinor: '17511', reason: 'On the paper' },
      'csrf-1',
      { actionKey: 'shipping.courier-invoice.enter-gst', subject: `${DETAIL.id}:3` },
    ]);
    await waitFor(() => expect(factOf('GST in the total')).toBe('$175.11, entered by hand'));
    expect(factOf('GST entered on')).toBe('24 Dec 2026');
    expect(factOf('Reason for the GST')).toBe('On the paper');
    expect(screen.queryByText('The GST of this invoice is not known')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Change GST' }));
  });

  it('shows a GST the file states, or that there is none, with nothing to enter', () => {
    const known = { ...DETAIL.gst, knownMinor: '17511', unknownCount: 0 };
    for (const [gst, text] of [
      [known, '$175.11'],
      [{ ...known, none: true, knownMinor: '0' }, 'No GST charged'],
    ] as const) {
      detail = { ...DETAIL, gst };
      check();
      expect(screen.getByText('GST in the total').nextElementSibling?.textContent).toBe(text);
      expect(screen.queryByRole('button', { name: /GST$/ })).toBeNull();
      cleanup();
    }
  });

  it('reads the page again when the invoice changed meanwhile', async () => {
    serve((method) =>
      method === 'POST' ? refused('shipping.courier-invoice-confirmed') : undefined,
    );
    check();
    await rowOf('MP-7K3D-9QX1-1');
    const before = asked('GET', `${ONE}/lines?`).length;
    fireEvent.click(screen.getByRole('button', { name: 'Dispute: MP-7K3D-9QX1-1' }));
    expect(await screen.findByText(/The invoice changed in the meantime/)).toBeTruthy();
    await waitFor(() => expect(asked('GET', `${ONE}/lines?`).length).toBe(before + 1));
  });

  it('says when the figures could not be read again, and reads them on Try again', async () => {
    let down = false;
    serve((method, path) => {
      if (method === 'POST') return ok({ undecidedCount: 9, changedCount: 1, skipped: [] });
      return down && path === ONE ? refused('network', 0) : undefined;
    });
    check();
    await rowOf('MP-7K3D-9QX1-1');
    expect(screen.queryByText(/could not be updated/)).toBeNull();

    down = true;
    fireEvent.click(screen.getByRole('button', { name: 'Dispute: MP-7K3D-9QX1-1' }));
    const banner = (await screen.findByText(/could not be updated/)).closest('[role="alert"]');
    // The figures read before stay on the page.
    expect(screen.getByRole('heading', { level: 1, name: DETAIL.number })).toBeTruthy();

    down = false;
    fireEvent.click(within(banner as HTMLElement).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(/could not be updated/)).toBeNull());
  });

  it('is read-only without the manage key', async () => {
    check({ canManage: false, canOpenOrders: false });
    const row = within(await rowOf('MP-7K3D-9QX1-1'));
    expect(row.queryAllByRole('button')).toEqual([]);
    for (const name of ['Void', 'Confirm', 'Enter GST'])
      expect(screen.queryByRole('button', { name })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select MP-7K3D-9QX1-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual([
      'Export…',
    ]);
  });
});

describe('Add invoice', () => {
  const add = () =>
    show(
      <AddInvoice
        fleets={['uber_direct', 'zoom2u']}
        currency="AUD"
        today="2026-12-24"
        csrfToken="csrf-1"
      />,
    );
  const type = (label: string | RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const fill = async () => {
    type('Courier', 'uber_direct');
    type('Invoice number', ' UD-1 ');
    type('Invoice date', '2026-12-23');
    type(/^Invoice total/, '1,926.20');
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
    fireEvent.change(input, { target: { files: [new File(['a,b'], 'uber.csv')] } });
    await screen.findByText('uber.csv');
    fireEvent.click(screen.getByRole('button', { name: 'Match the columns' }));
  };
  const HEAD = { fleet: 'uber_direct', data: btoa('a,b') };

  it('says what the first step lacks, without asking the API', () => {
    add();
    type('Invoice date', '2026-12-25');
    fireEvent.click(screen.getByRole('button', { name: 'Match the columns' }));
    for (const text of [
      'Choose a courier.',
      'Type the invoice number.',
      'The date cannot be in the future.',
      'Type the total as an amount, such as 1926.20.',
      "Choose the courier's file.",
    ])
      expect(screen.getByText(text)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('matches the columns, asks for the words of the type column and opens the check page', async () => {
    serve((_, path, body) =>
      path === `${LIST}/file-columns`
        ? ok({ ...FILE, kinds: (body as { kindColumn?: number }).kindColumn === 1 ? KINDS : null })
        : path === LIST
          ? ok({ id: 'inv-9', lineCount: 153, undecidedCount: 12, skipped: [] })
          : undefined,
    );
    add();
    await fill();
    expect(
      await screen.findByText(
        'Uber Direct · 153 rows. We remember this for the next Uber Direct file.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Column 6 (no heading)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Check invoice' }));
    expect(screen.getByText('Choose the column with the amount.')).toBeTruthy();
    type('Use Delivery ID as', 'courierReference');
    type('Use Total as', 'amount');
    type('Use Charge type as', 'kind');
    await screen.findByLabelText('return trip');
    expect(screen.getByLabelText('delivery fee')).toHaveProperty('value', 'delivery');
    expect(
      screen.getByText('Choose a type for each word of the type of charge column.'),
    ).toBeTruthy();
    type('return trip', 'return');
    // GST inside the amounts with no column for it: said before the invoice is added.
    expect(screen.getByText(/the GST stays unknown/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /^GST is in its own column/ }));
    expect(screen.getByText('Choose the column with the GST.')).toBeTruthy();
    expect(screen.queryByText(/the GST stays unknown/)).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'No GST on this invoice' }));
    expect(screen.queryAllByRole('option', { name: 'GST' })).toEqual([]);
    fireEvent.click(screen.getByRole('radio', { name: 'Amounts include GST' }));
    fireEvent.click(screen.getByRole('button', { name: 'Check invoice' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/delivery-costs/invoices/inv-9'));
    expect(asked('POST', LIST).at(-1)!.slice(1)).toEqual([
      LIST,
      {
        ...HEAD,
        number: 'UD-1',
        issuedOn: '2026-12-23',
        totalMinor: '192620',
        mapping: {
          columns: {
            courierReference: 0,
            orderReference: null,
            kind: 1,
            amount: 2,
            date: null,
            gst: null,
          },
          dateFormat: null,
          amountsIncludeGst: true,
          noGst: false,
          kindWords: [
            { word: 'delivery fee', kind: 'delivery' },
            { word: 'return trip', kind: 'return' },
          ],
        },
      },
      'csrf-1',
    ]);
  });

  const LAYOUT = {
    columns: {
      courierReference: 0,
      orderReference: null,
      kind: null,
      amount: 2,
      date: null,
      gst: null,
    },
    dateFormat: null,
    amountsIncludeGst: true,
    noGst: false,
    kindWords: [],
  };
  const known = (answer: ApiResult<unknown>) =>
    serve((_, path) =>
      path === `${LIST}/file-columns`
        ? ok({ ...FILE, layout: LAYOUT })
        : path === LIST
          ? answer
          : undefined,
    );

  it('shows the rows it left out before the check page', async () => {
    known(
      ok({
        id: 'inv-9',
        lineCount: 152,
        undecidedCount: 0,
        skipped: [{ rowNumber: 154, reason: 'total' }],
      }),
    );
    add();
    await fill();
    fireEvent.click(await screen.findByRole('button', { name: 'Check invoice' }));
    expect(await screen.findByText('Row 154: the total of the file')).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Check the lines' }).getAttribute('href')).toBe(
      '/delivery-costs/invoices/inv-9',
    );
  });

  it('names the refused rows and keeps the choices', async () => {
    known(
      refused('shipping.courier-invoice-rows-invalid', 422, {
        rows: [{ rowNumber: 12, code: 'amount-invalid' }],
        rowCount: 21,
      }),
    );
    add();
    await fill();
    fireEvent.click(await screen.findByRole('button', { name: 'Check invoice' }));
    expect(await screen.findByText('Row 12: the amount is not an amount')).toBeTruthy();
    expect(screen.getByText('20 more rows')).toBeTruthy();
    expect(screen.getByLabelText('Use Total as')).toHaveProperty('value', 'amount');
  });

  it('goes back to the number when the courier has it already', async () => {
    known(refused('shipping.courier-invoice-number-taken'));
    add();
    await fill();
    fireEvent.click(await screen.findByRole('button', { name: 'Check invoice' }));
    expect(await screen.findByText(/already has an invoice with this number/)).toBeTruthy();
    expect(screen.getByLabelText('Invoice number')).toHaveProperty('value', ' UD-1 ');
  });

  it('refuses a file over 5 MB before it is sent', async () => {
    add();
    const big = new File(['x'], 'big.csv');
    Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 + 1 });
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
    fireEvent.change(input, { target: { files: [big] } });
    expect(await screen.findByText('The file is larger than 5 MB.')).toBeTruthy();
    expect(screen.queryByText('big.csv')).toBeNull();
  });
});
