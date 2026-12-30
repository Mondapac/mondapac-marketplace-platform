// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import type { AdminSession } from '../../../src/server/session.ts';
import { WalletPage } from '../../../src/wallet/wallet-page.tsx';
import StoreCreditPageRoute from './page.tsx';

// The Store credit page: the permission gate, the view of a link (the older ?status= too), the
// Market's List paging setting, and a heading on every branch.

const mocks = vi.hoisted(() => ({ get: vi.fn(), session: vi.fn() }));

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('../../../src/server/server-fetch.ts', () => ({ serverGet: mocks.get }));
vi.mock('../../../src/server/session.ts', () => ({ requireSession: mocks.session }));
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock('../../../src/server/config.ts', () => ({ panelConfig: () => ({}) }));
vi.mock('../../../src/server/bff.ts', () => ({ panelHostFor: () => ({ marketId: 'AU' }) }));
vi.mock('../../../src/wallet/credit-requests-list.tsx', () => ({
  CreditRequestsList: (props: {
    readonly initialView: string;
    readonly paging: string;
    readonly marketId: string;
    readonly csrfToken: string;
    readonly initialAsk: unknown;
    readonly can: unknown;
  }) => (
    <p
      data-view={props.initialView}
      data-paging={props.paging}
      data-market={props.marketId}
      data-csrf={props.csrfToken}
      data-ask={JSON.stringify(props.initialAsk)}
      data-can={JSON.stringify(props.can)}
    >
      the list
    </p>
  ),
}));
vi.mock('../../../src/server/admin-shell.tsx', () => ({
  AdminShell: ({ children }: { readonly children: ReactNode }) => <main>{children}</main>,
}));

const VIEW = 'wallet.credit.view';
const session = (permissionKeys: string[]): AdminSession => ({
  accountId: 'a',
  roleId: 'r',
  permissionKeys,
  secondFactorActive: true,
  lastSignInAt: null,
  timezone: null,
  marketTimezone: 'UTC',
  locale: null,
  email: 'ada@example.test',
  displayName: 'Ada',
  csrfToken: 'csrf-1',
});
const search = (view?: string, status?: string, customer?: string) => ({
  searchParams: Promise.resolve({ view, status, customer }),
});
/** The page is a WalletPage element; the frame is an async server component, so it is run here. */
const show = async (...args: Parameters<typeof StoreCreditPageRoute>) =>
  render(
    await WalletPage(
      (await StoreCreditPageRoute(...args)).props as Parameters<typeof WalletPage>[0],
    ),
  );
const list = () => document.querySelector('[data-view]');

const EMPTY = { kind: 'ok', body: { entries: [], more: false, names: 'shown' } };
/** What the API says about the settlements that wait; List paging is always "pages". */
const answer = (waiting: unknown) =>
  mocks.get.mockImplementation((path: string) =>
    Promise.resolve(
      path === 'wallet/admin/settlements/waiting'
        ? waiting
        : { kind: 'ok', body: { listPaging: 'pages' } },
    ),
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ kind: 'ok', session: session([VIEW]) });
  answer(EMPTY);
});
afterEach(cleanup);

describe('Store credit page', () => {
  it('shows the list to an admin who may view credit, on Pending by default', async () => {
    await show(search());
    expect(screen.getByText('the list')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Store credit' })).toBeTruthy();
    expect(list()?.getAttribute('data-view')).toBe('pending');
    expect(list()?.getAttribute('data-paging')).toBe('pages');
    expect(list()?.getAttribute('data-market')).toBe('AU');
    expect(list()?.getAttribute('data-csrf')).toBe('csrf-1');
    expect(mocks.get).toHaveBeenCalledWith('settings/admin/list-paging');
  });

  it('opens the view of the link, and an unknown one as Pending', async () => {
    await show(search('all'));
    expect(list()?.getAttribute('data-view')).toBe('all');
    cleanup();
    await show(search('everything'));
    expect(list()?.getAttribute('data-view')).toBe('pending');
  });

  it.each(['pending', 'decided', 'granted'])(
    'still opens the view of an older ?status=%s link',
    async (status) => {
      await show(search(undefined, status));
      expect(list()?.getAttribute('data-view')).toBe(status);
    },
  );

  it('prefers ?view= to ?status=, and ignores a status that was never a tab', async () => {
    await show(search('granted', 'decided'));
    expect(list()?.getAttribute('data-view')).toBe('granted');
    cleanup();
    await show(search(undefined, 'rejected'));
    expect(list()?.getAttribute('data-view')).toBe('pending');
  });

  it('opens the dialog for the customer of a link, and says when the link is not valid', async () => {
    const id = '0190a000-0000-7000-8000-0000000000c1';
    await show(search());
    expect(list()?.getAttribute('data-ask')).toBe('null');
    cleanup();
    await show(search(undefined, undefined, id.toUpperCase()));
    expect(JSON.parse(list()!.getAttribute('data-ask')!)).toEqual({
      kind: 'customer',
      customer: { accountId: id, name: null },
    });
    cleanup();
    await show(search(undefined, undefined, 'ada@example.test'));
    expect(JSON.parse(list()!.getAttribute('data-ask')!)).toEqual({ kind: 'invalid-link' });
  });

  it.each([
    ['wallet.credit.issue', { issue: true, customers: false, settings: false }],
    ['customers.customers.view', { issue: false, customers: true, settings: false }],
    ['identity.customer-account.view', { issue: false, customers: false, settings: false }],
    ['wallet.settings.view', { issue: false, customers: false, settings: true }],
  ])('opens with %s only what that permission is for', async (key, can) => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session([VIEW, key]) });
    await show(search());
    expect(JSON.parse(list()!.getAttribute('data-can')!)).toEqual(can);
  });

  it('uses Previous and next when the List paging setting cannot be read', async () => {
    mocks.get.mockResolvedValue({ kind: 'unavailable' });
    await show(search());
    expect(list()?.getAttribute('data-paging')).toBe('prev-next');
  });

  it('says how many settlements wait for a second admin, with the way to them', async () => {
    answer({ kind: 'ok', body: { entries: [{}, {}], more: false } });
    await show(search());
    expect(
      screen.getByText(/^2 requests to remove store credit wait for a second admin/),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See requests' }).getAttribute('href')).toBe(
      '/store-credit/settlements',
    );
    cleanup();
    answer({ kind: 'ok', body: { entries: [{}], more: true } });
    await show(search());
    expect(screen.getByText(/^More than 1 requests/)).toBeTruthy();
  });

  it.each([EMPTY, { kind: 'unavailable' }])(
    'says nothing about settlements when none wait or they cannot be read',
    async (waiting) => {
      answer(waiting);
      await show(search());
      expect(screen.queryByRole('link', { name: 'See requests' })).toBeNull();
      expect(screen.getByText('the list')).toBeTruthy();
    },
  );

  it('shows no list without the view permission, but still a heading and a way back', async () => {
    mocks.session.mockResolvedValue({ kind: 'ok', session: session([]) });
    await show(search());
    expect(screen.queryByText('the list')).toBeNull();
    expect(screen.getByText(messages.wallet['no-access'])).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Store credit' })).toBeTruthy();
    expect(screen.getByRole('link', { name: messages.wallet['back-home'] })).toBeTruthy();
  });

  it('shows the way to retry when the session cannot be read', async () => {
    mocks.session.mockResolvedValue({ kind: 'unavailable' });
    await show(search());
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
