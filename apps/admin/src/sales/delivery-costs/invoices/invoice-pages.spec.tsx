// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../messages/en.json';

const { serverGet, notFound } = vi.hoisted(() => ({
  serverGet: vi.fn<(path: string) => Promise<unknown>>(),
  notFound: vi.fn(() => {
    throw new Error('not found');
  }),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  redirect: vi.fn(),
  notFound,
}));
vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('../../../server/session.ts', () => ({ requireSession: vi.fn() }));
vi.mock('../../../server/server-fetch.ts', () => ({ serverGet }));
vi.mock('../../../server/config.ts', () => ({ panelConfig: () => ({}) }));
vi.mock('../../../server/bff.ts', () => ({ panelHostFor: () => ({ marketId: 'AU' }) }));
vi.mock('../../../server/admin-shell.tsx', () => ({
  AdminShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('./invoice-check.tsx', () => ({
  InvoiceCheck: (props: { canManage: boolean; canOpenOrders: boolean; paging: string }) => (
    <p>
      the check, {props.paging}, manage {String(props.canManage)}, orders{' '}
      {String(props.canOpenOrders)}
    </p>
  ),
}));
vi.mock('./add-invoice.tsx', () => ({
  AddInvoice: (props: { currency: string; fleets: readonly string[] }) => (
    <p>
      the form, {props.currency}, {props.fleets.length} couriers
    </p>
  ),
}));

import CheckPage from '../../../../app/(shell)/delivery-costs/invoices/[invoiceId]/page.tsx';
import NewPage from '../../../../app/(shell)/delivery-costs/invoices/new/page.tsx';
import { requireSession } from '../../../server/session.ts';
import { DETAIL, invoiceList } from './invoice.fixture.ts';

const VIEW = 'shipping.courier-invoice.view';
const MANAGE = 'shipping.courier-invoice.manage';
let answer: unknown;

beforeEach(() => {
  serverGet.mockImplementation((path) =>
    Promise.resolve(
      path === 'settings/admin/list-paging'
        ? { kind: 'ok', body: { listPaging: 'pages' } }
        : answer,
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function show(keys: string[], page: () => Promise<ReactNode>) {
  vi.mocked(requireSession).mockResolvedValue({
    kind: 'ok',
    session: {
      permissionKeys: keys,
      csrfToken: 'csrf',
      accountId: 'a1',
      timezone: null,
      marketTimezone: 'Australia/Brisbane',
    },
  } as never);
  const body = await page();
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {body}
    </NextIntlClientProvider>,
  );
}
const check = (invoiceId: string = DETAIL.id) =>
  CheckPage({ params: Promise.resolve({ invoiceId }) });

describe('the courier invoice pages', () => {
  it('opens the check page with what the session may do', async () => {
    answer = { kind: 'ok', body: DETAIL };
    await show([VIEW, MANAGE], check);
    expect(screen.getByText('the check, pages, manage true, orders false')).toBeTruthy();
    expect(serverGet).toHaveBeenCalledWith(`shipping/admin/courier-invoices/${DETAIL.id}`);
  });

  it('asks the API nothing without the key, or for an address that is no id', async () => {
    await show([MANAGE], check);
    expect(screen.getByText(/don't have access to courier invoices/)).toBeTruthy();
    await expect(check('new-one')).rejects.toThrow('not found');
    expect(serverGet).not.toHaveBeenCalled();
  });

  it.each([
    [{ kind: 'not-found' }, 'This invoice does not exist.'],
    [{ kind: 'error' }, /could not be done/],
  ])('says so for %j', async (given, text) => {
    answer = given;
    await show([VIEW], check);
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Invoices' })).toBeTruthy();
  });

  it('opens Add with the couriers and the currency of the Market, for the manage key only', async () => {
    answer = { kind: 'ok', body: invoiceList() };
    await show([VIEW, MANAGE], NewPage);
    expect(screen.getByText('the form, AUD, 4 couriers')).toBeTruthy();
    cleanup();
    serverGet.mockClear();
    await show([VIEW], NewPage);
    expect(screen.getByText(/don't have access to add/)).toBeTruthy();
    expect(serverGet).not.toHaveBeenCalled();
  });
});
